"""Generator behaviour and the WAY-115 acceptance criteria. No network anywhere."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest
from creative_helpers import (
    EXPECTED_AD_SETS,
    GARBAGE_REPLY,
    FakeCreativeLLM,
    llm_reply,
    llm_reply_missing_an_ad_set,
)

from ads_pilot_engine.creative import (
    META_LIMITS,
    NO_LLM_CREATIVE_WARNING,
    AdSetCreative,
    CopyLimitError,
    CreativeInputError,
    CreativeSet,
    MetaCopyLimits,
    enforce,
    generate_creative,
)

COPY_FIELDS = ("headlines", "primary_texts", "descriptions")


def _texts(creative: AdSetCreative, attribute: str) -> list[str]:
    return [variant.text for variant in getattr(creative, attribute)]


# --------------------------------------------------------------------------------------
# One creative per ad set, named to match
# --------------------------------------------------------------------------------------


def test_one_ad_set_creative_per_brief_ad_set(brief: Any) -> None:
    creative = generate_creative(brief)
    names = [ad_set.ad_set_name for ad_set in creative.ad_sets]
    assert names == [ad_set.name for ad_set in brief.budget_split.ad_sets]
    assert names == list(EXPECTED_AD_SETS)


def test_the_creative_set_reports_the_brief_objective(brief: Any) -> None:
    creative = generate_creative(brief)
    assert creative.brief_objective == brief.objective.value


def test_every_ad_set_creative_is_a_validated_model(brief: Any) -> None:
    creative = generate_creative(brief)
    assert isinstance(creative, CreativeSet)
    assert all(isinstance(ad_set, AdSetCreative) for ad_set in creative.ad_sets)


def test_the_result_carries_the_limits_it_was_built_with(brief: Any) -> None:
    limits = MetaCopyLimits(headline=10, primary_text=20, description=5)
    creative = generate_creative(brief, limits=limits)
    assert creative.limits == limits


# --------------------------------------------------------------------------------------
# Variant counts
# --------------------------------------------------------------------------------------


@pytest.mark.parametrize("variants", [1, 2, 3, 4, 5])
def test_variants_n_gives_n_distinct_variants_per_field(brief: Any, variants: int) -> None:
    creative = generate_creative(brief, variants=variants)
    for ad_set in creative.ad_sets:
        for attribute in COPY_FIELDS:
            texts = _texts(ad_set, attribute)
            assert len(texts) == variants, (ad_set.ad_set_name, attribute, texts)
            assert len(set(texts)) == variants, (ad_set.ad_set_name, attribute, texts)


@pytest.mark.parametrize("variants", [0, -1, 6, 100])
def test_variants_outside_the_allowed_range_raises_creative_input_error(
    brief: Any, variants: int
) -> None:
    with pytest.raises(CreativeInputError):
        generate_creative(brief, variants=variants)


def test_variants_of_six_is_rejected_even_though_the_pool_is_wider(brief: Any) -> None:
    with pytest.raises(CreativeInputError) as info:
        generate_creative(brief, variants=6)
    assert "5" in str(info.value)


def test_a_non_integer_variants_raises_creative_input_error(brief: Any) -> None:
    with pytest.raises(CreativeInputError):
        generate_creative(brief, variants="three")  # type: ignore[arg-type]


def test_a_custom_variant_cap_limits_the_range(brief: Any) -> None:
    limits = MetaCopyLimits(max_variants_per_field=2)
    with pytest.raises(CreativeInputError):
        generate_creative(brief, variants=3, limits=limits)
    assert len(generate_creative(brief, variants=2, limits=limits).ad_sets) == len(EXPECTED_AD_SETS)


# --------------------------------------------------------------------------------------
# Everything fits the limits
# --------------------------------------------------------------------------------------


def test_every_text_fits_within_the_default_limits(brief: Any) -> None:
    creative = generate_creative(brief)
    for ad_set in creative.ad_sets:
        for variant in ad_set.headlines:
            assert len(variant.text) <= META_LIMITS.headline
        for variant in ad_set.primary_texts:
            assert len(variant.text) <= META_LIMITS.primary_text
        for variant in ad_set.descriptions:
            assert len(variant.text) <= META_LIMITS.description


def test_truncated_variants_record_their_original_length(brief: Any) -> None:
    creative = generate_creative(brief)
    truncated = [
        variant
        for ad_set in creative.ad_sets
        for attribute in COPY_FIELDS
        for variant in getattr(ad_set, attribute)
        if variant.truncated
    ]
    assert truncated, "the template copy is expected to overrun at least one limit"
    for variant in truncated:
        limit = META_LIMITS.limit_for(variant.field)
        assert variant.text.endswith("…")
        assert len(variant.text) <= limit
        assert variant.original_length is not None
        assert variant.original_length > len(variant.text)


def test_truncation_is_reported_in_the_warnings(brief: Any) -> None:
    creative = generate_creative(brief)
    assert any("truncated" in warning for warning in creative.warnings)


def test_custom_limits_are_honoured(brief: Any) -> None:
    limits = MetaCopyLimits(headline=10, primary_text=20, description=5)
    creative = generate_creative(brief, limits=limits)
    assert creative.limits == limits
    for ad_set in creative.ad_sets:
        for variant in ad_set.headlines:
            assert len(variant.text) <= 10
            assert variant.truncated
        for variant in ad_set.primary_texts:
            assert len(variant.text) <= 20
        for variant in ad_set.descriptions:
            assert len(variant.text) <= 5


def test_a_tighter_limit_can_leave_fewer_variants_and_says_so(brief: Any) -> None:
    """Distinct copy can collapse once truncated; the shortfall is reported, not hidden."""
    creative = generate_creative(brief, variants=5, limits=MetaCopyLimits(headline=8))
    for ad_set in creative.ad_sets:
        assert len(ad_set.headlines) <= 5
    warning_text = " ".join(creative.warnings)
    assert "truncat" in warning_text
    assert "distinct" in warning_text


# --------------------------------------------------------------------------------------
# Concepts
# --------------------------------------------------------------------------------------


def test_every_ad_set_has_an_image_and_a_video_concept(brief: Any) -> None:
    creative = generate_creative(brief)
    for ad_set in creative.ad_sets:
        formats = {concept.format for concept in ad_set.concepts}
        assert "image" in formats, ad_set.ad_set_name
        assert "video" in formats, ad_set.ad_set_name


def test_video_concepts_carry_a_duration_and_image_concepts_do_not(brief: Any) -> None:
    creative = generate_creative(brief)
    for ad_set in creative.ad_sets:
        for concept in ad_set.concepts:
            if concept.format == "video":
                assert concept.duration_seconds is not None
            else:
                assert concept.duration_seconds is None


def test_concepts_are_text_only_with_no_asset_or_url(brief: Any) -> None:
    creative = generate_creative(brief)
    for ad_set in creative.ad_sets:
        for concept in ad_set.concepts:
            dumped = concept.model_dump()
            for forbidden in ("asset", "asset_id", "url", "image_url", "video_url", "path"):
                assert forbidden not in dumped, forbidden
            assert concept.visual_direction
            assert concept.composition
            assert concept.rationale


# --------------------------------------------------------------------------------------
# No LLM
# --------------------------------------------------------------------------------------


def test_with_no_llm_the_result_is_template_based_and_warns(brief: Any) -> None:
    creative = generate_creative(brief, llm=None)
    assert creative.generated_by == "templates"
    assert NO_LLM_CREATIVE_WARNING in creative.warnings


def test_the_no_llm_warning_names_jordan(brief: Any) -> None:
    creative = generate_creative(brief, llm=None)
    assert any("needs-jordan" in warning for warning in creative.warnings)


def test_two_template_runs_are_deterministic(brief: Any) -> None:
    first = generate_creative(brief)
    second = generate_creative(brief)
    assert first.model_dump() == second.model_dump()


def test_the_same_brief_object_from_a_fresh_input_is_deterministic(
    minimal_raw: dict[str, Any],
) -> None:
    from ads_pilot_engine.brief import generate_brief

    first = generate_creative(generate_brief(minimal_raw))
    second = generate_creative(generate_brief(minimal_raw))
    assert first.model_dump() == second.model_dump()


# --------------------------------------------------------------------------------------
# The LLM path
# --------------------------------------------------------------------------------------


def test_a_valid_llm_reply_is_used_and_labelled(brief: Any) -> None:
    llm = FakeCreativeLLM(llm_reply())
    creative = generate_creative(brief, llm=llm)
    assert creative.generated_by == "llm"
    assert NO_LLM_CREATIVE_WARNING not in creative.warnings
    assert len(llm.calls) == 1
    texts = _texts(creative.ad_sets[0], "headlines")
    assert all("Headline" in text for text in texts)


def test_the_llm_prompt_states_the_limits(brief: Any) -> None:
    llm = FakeCreativeLLM(llm_reply())
    generate_creative(brief, llm=llm)
    _system, user = llm.calls[0]
    assert str(META_LIMITS.primary_text) in user
    assert str(META_LIMITS.headline) in user
    assert str(META_LIMITS.description) in user


def test_the_llm_prompt_lists_every_ad_set(brief: Any) -> None:
    llm = FakeCreativeLLM(llm_reply())
    generate_creative(brief, llm=llm)
    _system, user = llm.calls[0]
    for name in EXPECTED_AD_SETS:
        assert name in user


def test_over_limit_llm_copy_is_truncated_with_a_warning(brief: Any) -> None:
    long_headline = next(
        entry
        for entry in json.loads(llm_reply(long_headline=True))["ad_sets"]
        if entry["name"] == EXPECTED_AD_SETS[0]
    )
    original = long_headline["headlines"][0]
    assert len(original) > META_LIMITS.headline

    creative = generate_creative(brief, llm=FakeCreativeLLM(llm_reply(long_headline=True)))
    assert creative.generated_by == "llm"
    headline = creative.ad_sets[0].headlines[0]
    assert headline.text.endswith("…")
    assert len(headline.text) <= META_LIMITS.headline
    assert headline.truncated is True
    assert headline.original_length == len(original)
    assert any("truncated" in warning for warning in creative.warnings)


def test_over_limit_llm_copy_raises_in_reject_mode(brief: Any) -> None:
    """Over-long copy is a policy question, not an LLM failure: reject mode must raise."""
    with pytest.raises(CopyLimitError) as info:
        generate_creative(
            brief, llm=FakeCreativeLLM(llm_reply(long_headline=True)), policy="reject"
        )
    assert info.value.field == "headline"
    assert info.value.limit == META_LIMITS.headline
    assert info.value.length > META_LIMITS.headline


def test_reject_mode_raises_on_template_copy_too(brief: Any) -> None:
    with pytest.raises(CopyLimitError):
        generate_creative(brief, llm=None, policy="reject")


def test_reject_mode_passes_when_nothing_overruns(brief: Any) -> None:
    creative = generate_creative(
        brief, llm=None, policy="reject", limits=MetaCopyLimits(primary_text=500, headline=200)
    )
    assert creative.generated_by == "templates"
    assert all(not variant.truncated for ad_set in creative.ad_sets for variant in ad_set.headlines)


def test_an_unknown_policy_raises_creative_input_error(brief: Any) -> None:
    with pytest.raises(CreativeInputError):
        generate_creative(brief, policy="queue")  # type: ignore[arg-type]


# --------------------------------------------------------------------------------------
# LLM failure falls back to templates
# --------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("reply", "label"),
    [
        (GARBAGE_REPLY, "bad JSON"),
        ("[]", "JSON that is not an object"),
        ('{"ad_sets": []}', "an empty ad set list"),
        ('{"ad_sets": [{"name": "not-an-ad-set"}]}', "an unknown ad set name"),
        (llm_reply_missing_an_ad_set(), "a missing ad set"),
        (
            '{"ad_sets": [{"name": "broad-local", "headlines": [], "primary_texts": ["x"], '
            '"descriptions": ["y"], "concepts": [{"format": "image", "title": "t", '
            '"visual_direction": "v", "composition": "c", "rationale": "r"}]}]}',
            "a blank list",
        ),
    ],
)
def test_a_bad_llm_reply_falls_back_to_templates_with_a_warning(
    brief: Any, reply: str, label: str
) -> None:
    creative = generate_creative(brief, llm=FakeCreativeLLM(reply))
    assert creative.generated_by == "templates", label
    assert any("fell back" in warning for warning in creative.warnings), label
    # A provider *was* configured here, so the "no key set" warning would be false.
    assert NO_LLM_CREATIVE_WARNING not in creative.warnings, label


def test_a_raising_llm_falls_back_to_templates_with_a_warning(brief: Any) -> None:
    creative = generate_creative(brief, llm=FakeCreativeLLM(ConnectionError("network is down")))
    assert creative.generated_by == "templates"
    assert any("ConnectionError" in warning for warning in creative.warnings)
    assert NO_LLM_CREATIVE_WARNING not in creative.warnings


def test_the_fallback_copy_matches_a_plain_template_run(brief: Any) -> None:
    fallback = generate_creative(brief, llm=FakeCreativeLLM(GARBAGE_REPLY))
    plain = generate_creative(brief, llm=None)
    assert [ad_set.model_dump() for ad_set in fallback.ad_sets] == [
        ad_set.model_dump() for ad_set in plain.ad_sets
    ]


def test_a_video_concept_without_a_duration_from_the_llm_falls_back(brief: Any) -> None:
    reply = json.dumps(
        {
            "ad_sets": [
                {
                    "name": name,
                    "primary_texts": ["Primary text."],
                    "headlines": ["Short headline"],
                    "descriptions": ["Short"],
                    "concepts": [
                        {
                            "format": "video",
                            "title": "t",
                            "visual_direction": "v",
                            "composition": "c",
                            "rationale": "r",
                        }
                    ],
                }
                for name in EXPECTED_AD_SETS
            ]
        }
    )
    creative = generate_creative(brief, llm=FakeCreativeLLM(reply))
    assert creative.generated_by == "templates"
    assert any("fell back" in warning for warning in creative.warnings)


def test_a_valid_llm_reply_also_gets_validated_concepts(brief: Any) -> None:
    creative = generate_creative(brief, llm=FakeCreativeLLM(llm_reply()))
    for ad_set in creative.ad_sets:
        formats = {concept.format for concept in ad_set.concepts}
        assert formats == {"image", "video"}


# --------------------------------------------------------------------------------------
# No network anywhere
# --------------------------------------------------------------------------------------


ENGINE_SRC = str(Path(__file__).resolve().parents[2] / "src")

#: HTTP clients and provider SDKs that must never appear as a side effect of generating
#: creative. ``socket`` and ``urllib.parse`` are deliberately *not* in this set: pydantic
#: imports them for its own URL validation, so their presence says nothing about this package.
_NETWORK_CLIENTS = ("anthropic", "openai", "requests", "httpx", "urllib3", "aiohttp", "boto3")

_PROBE = f"""
import sys
from ads_pilot_engine.creative import generate_creative, META_LIMITS, enforce
from ads_pilot_engine.brief import generate_brief

brief = generate_brief({{
    "product_offer": "Daycare enrollment",
    "target_customer": "Parents of 0-5 year olds",
    "weekly_budget": "250",
    "geo": {{"center_label": "Daycare Hub", "radius": "10", "distance_unit": "mile"}},
}})
creative = generate_creative(brief)
print(creative.generated_by)
print(sorted({{n.split(".")[0] for n in sys.modules if n.split(".")[0] in {_NETWORK_CLIENTS!r}}}))
print(any(n.startswith("ads_pilot_engine.adapters") for n in sys.modules))
"""


def test_the_creative_package_imports_and_generates_without_any_network_client() -> None:
    """The whole acceptance path runs in a clean interpreter with no provider or HTTP client.

    Asserted in a subprocess so the result cannot be contaminated by modules another test in
    this session already imported.
    """
    env = {"PATH": "/usr/bin:/bin", "PYTHONPATH": ENGINE_SRC}
    result = subprocess.run(
        [sys.executable, "-c", _PROBE],
        capture_output=True,
        text=True,
        env=env,
        check=False,
    )
    assert result.returncode == 0, result.stderr
    lines = result.stdout.strip().splitlines()
    assert lines[0] == "templates"
    assert lines[1] == "[]", lines[1]  # no provider SDK, no HTTP client
    assert lines[2] == "False", lines[2]  # no ads-API adapter was ever imported
    assert enforce("Book a tour", META_LIMITS.headline, policy="truncate") == "Book a tour"
