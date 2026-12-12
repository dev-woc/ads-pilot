"""``formulate`` ties the two generators together: one brief, one creative set, one draft.

Covers the Epic WAY-113 acceptance criteria that belong to the pipeline rather than the
rendering or the CLI: the combined object, the ad-set alignment between the two halves, the
merged warning list, the ``variants`` argument, the ``reject`` policy and the LLM-degradation
path. No network anywhere.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any

import pytest
from formulate_helpers import EXPECTED_AD_SETS, FakeLLM

from ads_pilot_engine.brief import CampaignBrief, generate_brief
from ads_pilot_engine.brief.errors import BriefInputError, SplitError
from ads_pilot_engine.creative import (
    META_LIMITS,
    CopyLimitError,
    CreativeInputError,
    generate_creative,
)
from ads_pilot_engine.creative.limits import MetaCopyLimits
from ads_pilot_engine.formulate import CampaignFormulation, formulate
from ads_pilot_engine.formulate.pipeline import merge_warnings


def test_formulate_returns_a_formulation(daycare_formulation: CampaignFormulation) -> None:
    assert isinstance(daycare_formulation, CampaignFormulation)


def test_weekly_cap_is_the_confirmed_250(daycare_formulation: CampaignFormulation) -> None:
    """The daycare's confirmed $250/week is the cap that reaches both halves of the draft."""
    assert daycare_formulation.brief.budget_split.weekly_cap == Decimal("250.00")
    assert daycare_formulation.brief.input.weekly_budget == Decimal("250.00")


def test_creative_covers_the_brief_ad_sets_in_order(
    daycare_formulation: CampaignFormulation, expected_ad_set_names: list[str]
) -> None:
    """The creative half cannot drift from the brief: same ad sets, same order."""
    brief_names = [ad_set.name for ad_set in daycare_formulation.brief.budget_split.ad_sets]
    creative_names = [ad_set.ad_set_name for ad_set in daycare_formulation.creative.ad_sets]
    assert brief_names == expected_ad_set_names
    assert creative_names == brief_names


def test_generated_by_is_template_based_without_an_llm(
    daycare_formulation: CampaignFormulation,
) -> None:
    assert daycare_formulation.brief.generated_by == "rules"
    assert daycare_formulation.creative.generated_by == "templates"


def test_combined_warnings_keep_both_needs_jordan_warnings(
    daycare_formulation: CampaignFormulation,
) -> None:
    """Both generators warn about the missing key, and they say different things.

    The brief's warning names the rule-based *brief*, the creative's the template-based
    *creative*: they are not duplicates, so both are kept - and each is kept exactly once.
    """
    needs_jordan = [w for w in daycare_formulation.warnings if "needs-jordan" in w]
    assert len(needs_jordan) == 2
    assert any("rule-based brief" in w for w in needs_jordan)
    assert any("template-based creative" in w for w in needs_jordan)


def test_combined_warnings_have_no_exact_duplicates(
    daycare_formulation: CampaignFormulation,
) -> None:
    assert len(daycare_formulation.warnings) == len(set(daycare_formulation.warnings))


def test_combined_warnings_are_brief_then_creative(
    daycare_formulation: CampaignFormulation,
) -> None:
    """Order is preserved: every brief warning comes before every creative-only one."""
    expected = merge_warnings(
        daycare_formulation.brief.warnings, daycare_formulation.creative.warnings
    )
    assert daycare_formulation.warnings == expected


def test_merged_warnings_are_the_concatenation_when_nothing_repeats() -> None:
    assert merge_warnings(["a", "b"], ["c"]) == ["a", "b", "c"]


def test_merge_warnings_drops_exact_duplicates_keeping_first_seen_order() -> None:
    assert merge_warnings(["b", "a"], ["a", "c"], ["b", "c"]) == ["b", "a", "c"]


def test_merge_warnings_handles_empty_groups() -> None:
    assert merge_warnings([], []) == []
    assert merge_warnings(["x"], []) == ["x"]


def test_merge_warnings_keeps_different_warnings_that_share_a_prefix() -> None:
    """ "needs-jordan" is a prefix, not an identity: the two real warnings both survive."""
    brief_warning = "needs-jordan: no LLM provider key set; rule-based brief"
    creative_warning = "needs-jordan: no LLM provider key set; template-based creative"
    assert merge_warnings([brief_warning], [creative_warning]) == [brief_warning, creative_warning]


# --- variants ----------------------------------------------------------------


@pytest.mark.parametrize("variants", [1, 2, 3, 5])
def test_variants_argument_is_respected(
    daycare_raw: dict[str, Any], wide_limits: MetaCopyLimits, variants: int
) -> None:
    """With limits loose enough not to truncate, each field holds exactly ``variants`` strings."""
    formulation = formulate(daycare_raw, llm=None, variants=variants, limits=wide_limits)
    for ad_set in formulation.creative.ad_sets:
        assert len(ad_set.headlines) == variants
        assert len(ad_set.primary_texts) == variants
        assert len(ad_set.descriptions) == variants


def test_variants_defaults_to_three(
    daycare_raw: dict[str, Any], wide_limits: MetaCopyLimits
) -> None:
    formulation = formulate(daycare_raw, llm=None, limits=wide_limits)
    assert len(formulation.creative.ad_sets[0].headlines) == 3


@pytest.mark.parametrize("variants", [0, -1, 6, 100])
def test_out_of_range_variants_raises_creative_input_error(
    daycare_raw: dict[str, Any], variants: int
) -> None:
    """Past ``limits.max_variants_per_field`` (5) is the caller's error, not a quiet clamp."""
    with pytest.raises(CreativeInputError, match="variants"):
        formulate(daycare_raw, llm=None, variants=variants)


@pytest.mark.parametrize("variants", [True, "3", 2.5, None])
def test_non_integer_variants_raises_creative_input_error(
    daycare_raw: dict[str, Any], variants: Any
) -> None:
    with pytest.raises(CreativeInputError):
        formulate(daycare_raw, llm=None, variants=variants)


# --- policy ------------------------------------------------------------------


def test_reject_policy_with_a_tight_headline_limit_raises_copy_limit_error(
    daycare_raw: dict[str, Any],
) -> None:
    """A 5-character headline limit cannot fit the templates, so reject mode refuses the draft."""
    with pytest.raises(CopyLimitError) as excinfo:
        formulate(daycare_raw, llm=None, policy="reject", limits=MetaCopyLimits(headline=5))
    assert excinfo.value.field == "headline"
    assert excinfo.value.limit == 5
    assert excinfo.value.length > 5


def test_reject_policy_is_allowed_to_pass_when_the_copy_fits(
    daycare_raw: dict[str, Any], wide_limits: MetaCopyLimits
) -> None:
    """Reject is not a blanket failure: in-limit copy is accepted."""
    formulation = formulate(daycare_raw, llm=None, policy="reject", limits=wide_limits)
    assert formulation.creative.ad_sets


def test_copy_limit_error_is_a_creative_error_and_propagates_uncaught(
    daycare_raw: dict[str, Any],
) -> None:
    """The pipeline adds no containment of its own; the specific error reaches the caller."""
    from ads_pilot_engine.creative.errors import CreativeError

    with pytest.raises(CreativeError):
        formulate(daycare_raw, llm=None, policy="reject", limits=MetaCopyLimits(headline=5))


def test_truncate_policy_records_the_original_length(
    daycare_formulation: CampaignFormulation,
) -> None:
    """The daycare template copy is over the default limits, so it is cut and flagged."""
    truncated = [
        variant
        for ad_set in daycare_formulation.creative.ad_sets
        for variant in ad_set.headlines
        if variant.truncated
    ]
    assert truncated
    assert all(variant.original_length > len(variant.text) for variant in truncated)


def test_unknown_policy_raises_creative_input_error(daycare_raw: dict[str, Any]) -> None:
    with pytest.raises(CreativeInputError):
        formulate(daycare_raw, llm=None, policy="explode")  # type: ignore[arg-type]


# --- errors propagate untouched ----------------------------------------------


def test_brief_errors_are_not_swallowed(minimal_raw: dict[str, Any]) -> None:
    """An unfundable budget is a real answer, not something to hide behind a draft."""
    with pytest.raises(SplitError):
        formulate({**minimal_raw, "weekly_budget": "0.01"}, llm=None)


def test_invalid_input_raises_brief_input_error(minimal_raw: dict[str, Any]) -> None:
    with pytest.raises(BriefInputError):
        formulate({**minimal_raw, "weekly_budget": "abc"}, llm=None)


def test_unknown_input_key_raises_brief_input_error(minimal_raw: dict[str, Any]) -> None:
    with pytest.raises(BriefInputError):
        formulate({**minimal_raw, "unexpected": 1}, llm=None)


# --- LLM degradation ---------------------------------------------------------


def test_a_garbage_llm_still_yields_a_formulation(
    daycare_raw: dict[str, Any], garbage_llm: FakeLLM
) -> None:
    """Both generators degrade to their deterministic paths instead of failing the draft."""
    formulation = formulate(daycare_raw, llm=garbage_llm)
    assert isinstance(formulation, CampaignFormulation)
    assert formulation.brief.generated_by == "rules"
    assert formulation.creative.generated_by == "templates"
    assert formulation.brief.budget_split.weekly_cap == Decimal("250.00")


def test_a_garbage_llm_records_both_failures(
    daycare_raw: dict[str, Any], garbage_llm: FakeLLM
) -> None:
    formulation = formulate(daycare_raw, llm=garbage_llm)
    assert any("fell back to the rule-based brief" in w for w in formulation.warnings)
    assert any("fell back to template-based creative" in w for w in formulation.warnings)


def test_a_raising_llm_still_yields_a_formulation(
    daycare_raw: dict[str, Any], raising_llm: FakeLLM
) -> None:
    formulation = formulate(daycare_raw, llm=raising_llm)
    assert formulation.brief.generated_by == "rules"
    assert formulation.creative.generated_by == "templates"


def test_degraded_warnings_do_not_claim_no_key_was_set(
    daycare_raw: dict[str, Any], garbage_llm: FakeLLM
) -> None:
    """A key *was* set here, so the "no key" warning would be false and must not appear."""
    formulation = formulate(daycare_raw, llm=garbage_llm)
    assert not any("needs-jordan" in w for w in formulation.warnings)


def test_the_same_llm_is_passed_to_both_generators(daycare_raw: dict[str, Any]) -> None:
    """One provider, two prompts: the brief prompt first, then the creative prompt."""
    llm = FakeLLM("not json at all {{{")
    formulate(daycare_raw, llm=llm)
    assert len(llm.calls) == 2
    assert "Refine the audience targeting" in llm.calls[0][1]
    assert "Write Meta ad copy" in llm.calls[1][1]


def test_formulate_matches_calling_the_generators_by_hand(daycare_raw: dict[str, Any]) -> None:
    """`formulate` is exactly brief-then-creative, with the merged warnings."""
    brief: CampaignBrief = generate_brief(daycare_raw, llm=None)
    creative = generate_creative(brief, llm=None, variants=3, policy="truncate", limits=META_LIMITS)
    by_hand = CampaignFormulation(
        brief=brief,
        creative=creative,
        warnings=merge_warnings(brief.warnings, creative.warnings),
    )
    assert formulate(daycare_raw, llm=None) == by_hand


def test_creative_prompt_names_the_briefs_ad_sets(daycare_raw: dict[str, Any]) -> None:
    """The creative generator is driven by the brief, not by the raw input."""
    llm = FakeLLM("not json at all {{{")
    formulate(daycare_raw, llm=llm)
    creative_prompt = llm.calls[1][1]
    for name in EXPECTED_AD_SETS:
        assert name in creative_prompt


# --- custom limits flow through both halves ----------------------------------


def test_custom_limits_are_carried_on_the_creative_set(daycare_raw: dict[str, Any]) -> None:
    limits = MetaCopyLimits(primary_text=200, headline=27, description=25)
    formulation = formulate(daycare_raw, llm=None, limits=limits)
    assert formulation.creative.limits == limits
    assert formulation.creative.limits.headline == 27


def test_custom_limits_are_what_gets_enforced(daycare_raw: dict[str, Any]) -> None:
    """Every stored variant must fit the caller's limit, not the default one."""
    limits = MetaCopyLimits(headline=20)
    formulation = formulate(daycare_raw, llm=None, limits=limits)
    for ad_set in formulation.creative.ad_sets:
        for variant in ad_set.headlines:
            assert len(variant.text) <= 20


def test_default_limits_are_used_when_none_are_passed(daycare_raw: dict[str, Any]) -> None:
    formulation = formulate(daycare_raw, llm=None)
    assert formulation.creative.limits == META_LIMITS
