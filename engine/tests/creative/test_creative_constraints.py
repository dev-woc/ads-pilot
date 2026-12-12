"""Limit enforcement by hand: ``enforce``, the error types and the model validators."""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from ads_pilot_engine.creative import (
    META_LIMITS,
    AdSetCreative,
    ConceptBrief,
    CopyLimitError,
    CopyValidationError,
    CopyVariant,
    CreativeError,
    MetaCopyLimits,
    enforce,
)
from ads_pilot_engine.creative.limits import ELLIPSIS

# --------------------------------------------------------------------------------------
# The defaults the acceptance criteria pin down
# --------------------------------------------------------------------------------------


def test_the_default_limits_are_the_documented_meta_figures() -> None:
    assert META_LIMITS == MetaCopyLimits(
        primary_text=125, headline=40, description=30, max_variants_per_field=5
    )


@pytest.mark.parametrize(
    ("field", "expected"),
    [("primary_text", 125), ("headline", 40), ("description", 30)],
)
def test_limit_for_returns_the_per_field_limit(field: str, expected: int) -> None:
    assert META_LIMITS.limit_for(field) == expected


def test_limit_for_rejects_an_unknown_field() -> None:
    with pytest.raises(CopyValidationError):
        META_LIMITS.limit_for("body_copy")


def test_limits_are_frozen_and_forbid_unknown_fields() -> None:
    with pytest.raises(ValidationError):
        META_LIMITS.headline = 10  # type: ignore[misc]
    with pytest.raises(ValidationError):
        MetaCopyLimits(body_copy=99)


def test_a_field_limit_below_one_is_rejected() -> None:
    with pytest.raises(ValidationError):
        MetaCopyLimits(headline=0)


def test_the_defaults_docstring_cites_its_sources() -> None:
    """The plan requires the 125/40/30 defaults to carry their sources."""
    import ads_pilot_engine.creative.limits as limits_module

    doc = limits_module.__doc__ or ""
    assert "lookatyouradcopy.com/meta-ad-character-limits" in doc
    assert "facebook.com/business/ads-guide" in doc
    assert "27" in doc  # the stricter Facebook Feed headline figure
    assert "not hard platform caps" in doc


# --------------------------------------------------------------------------------------
# Text at or under the limit is untouched
# --------------------------------------------------------------------------------------


@pytest.mark.parametrize("limit", [1, 5, 40, 125])
def test_text_within_the_limit_is_unchanged(limit: int) -> None:
    text = "x" * limit
    assert enforce(text, limit, policy="truncate") == text
    assert enforce(text, limit, policy="reject") == text


def test_short_text_is_unchanged() -> None:
    assert enforce("Book a tour", 40, policy="truncate") == "Book a tour"


def test_whitespace_is_normalized_even_when_the_text_fits() -> None:
    assert enforce("  Book   a  tour \n", 40, policy="truncate") == "Book a tour"


# --------------------------------------------------------------------------------------
# Truncation
# --------------------------------------------------------------------------------------


def test_truncation_cuts_at_a_word_boundary_and_ends_with_an_ellipsis() -> None:
    text = "one two three four five six seven eight nine ten"
    out = enforce(text, 20, policy="truncate")
    assert len(out) <= 20
    assert out.endswith(ELLIPSIS)
    assert out == "one two three four" + ELLIPSIS
    # The word the boundary fell inside is gone, not cut in half.
    assert "fiv" not in out


@pytest.mark.parametrize(
    ("text", "limit"),
    [
        ("one two three four five six seven eight nine ten", 20),
        ("alpha beta gamma delta epsilon zeta eta theta", 11),
        ("Enrolling now at our daycare centre in the neighbourhood", 25),
    ],
)
def test_truncated_text_always_fits_and_ends_with_an_ellipsis(text: str, limit: int) -> None:
    out = enforce(text, limit, policy="truncate")
    assert 1 <= len(out) <= limit
    assert out.endswith(ELLIPSIS)


def test_truncation_drops_trailing_punctuation_before_the_ellipsis() -> None:
    out = enforce("Enrolling now, in the main room, today", 22, policy="truncate")
    assert len(out) <= 22
    assert out.endswith(ELLIPSIS)
    assert not out.endswith("," + ELLIPSIS)
    assert not out.endswith(" " + ELLIPSIS)


def test_a_single_long_word_is_cut_hard() -> None:
    """No word boundary exists, so the cut is a hard one at ``limit - 1``."""
    text = "supercalifragilisticexpialidocious"
    out = enforce(text, 10, policy="truncate")
    assert out == "supercali" + ELLIPSIS
    assert len(out) == 10


def test_a_single_long_word_in_a_sentence_is_cut_hard() -> None:
    out = enforce("Enroll supercalifragilisticexpialidocious", 12, policy="truncate")
    assert len(out) <= 12
    assert out.endswith(ELLIPSIS)
    # The boundary fell after "Enroll", so that word survives and the long one is gone.
    assert out == "Enroll" + ELLIPSIS


def test_ellipsis_counts_as_one_character() -> None:
    assert len(ELLIPSIS) == 1
    assert ELLIPSIS == "…"


def test_a_trailing_space_at_the_boundary_is_not_doubled_up() -> None:
    """The budget ends on a space, so it is dropped rather than left before the ellipsis."""
    out = enforce("one two three four", 9, policy="truncate")
    assert out == "one two" + ELLIPSIS
    assert len(out) <= 9
    assert " " + ELLIPSIS not in out


# --------------------------------------------------------------------------------------
# Reject mode
# --------------------------------------------------------------------------------------


def test_reject_mode_raises_copy_limit_error_with_the_details() -> None:
    text = "one two three four five six seven eight nine ten"
    with pytest.raises(CopyLimitError) as info:
        enforce(text, 20, policy="reject", field="headline")
    assert info.value.field == "headline"
    assert info.value.limit == 20
    assert info.value.length == len(text)
    assert "headline" in str(info.value)
    assert "20" in str(info.value)


def test_reject_mode_does_not_truncate_quietly() -> None:
    with pytest.raises(CopyLimitError):
        enforce("x" * 41, 40, policy="reject", field="headline")


def test_copy_limit_error_is_a_copy_validation_error_and_a_creative_error() -> None:
    with pytest.raises(CopyValidationError):
        enforce("x" * 41, 40, policy="reject")
    with pytest.raises(CreativeError):
        enforce("x" * 41, 40, policy="reject")


def test_reject_mode_leaves_in_limit_text_alone() -> None:
    assert enforce("x" * 40, 40, policy="reject", field="headline") == "x" * 40


# --------------------------------------------------------------------------------------
# Blank text and unusable arguments
# --------------------------------------------------------------------------------------


@pytest.mark.parametrize("text", ["", "   ", "\n\t ", "  "])
def test_blank_text_raises_copy_validation_error(text: str) -> None:
    with pytest.raises(CopyValidationError):
        enforce(text, 40, policy="truncate")


def test_blank_text_raises_in_reject_mode_too() -> None:
    with pytest.raises(CopyValidationError):
        enforce("   ", 40, policy="reject")


def test_a_non_positive_limit_raises_copy_validation_error() -> None:
    with pytest.raises(CopyValidationError):
        enforce("Book a tour", 0, policy="truncate")


# --------------------------------------------------------------------------------------
# The models refuse over-limit copy built by hand
# --------------------------------------------------------------------------------------


def _variant(field: str, text: str, limit: int) -> CopyVariant:
    return CopyVariant(
        field=field, text=text, truncated=len(text) > limit, original_length=len(text)
    )


def test_hand_built_headline_over_the_limit_is_rejected() -> None:
    with pytest.raises(ValidationError):
        AdSetCreative(
            ad_set_name="hand-built",
            headlines=[_variant("headline", "h" * 41, 40)],
            primary_texts=[_variant("primary_text", "p", 125)],
            descriptions=[_variant("description", "d", 30)],
            concepts=[
                ConceptBrief(
                    format="image",
                    title="t",
                    visual_direction="v",
                    composition="c",
                    rationale="r",
                )
            ],
        )


def test_hand_built_primary_text_over_the_limit_is_rejected() -> None:
    with pytest.raises(ValidationError):
        AdSetCreative(
            ad_set_name="hand-built",
            headlines=[_variant("headline", "h", 40)],
            primary_texts=[_variant("primary_text", "p" * 126, 125)],
            descriptions=[_variant("description", "d", 30)],
            concepts=[
                ConceptBrief(
                    format="image",
                    title="t",
                    visual_direction="v",
                    composition="c",
                    rationale="r",
                )
            ],
        )


def test_hand_built_variant_with_the_wrong_field_is_rejected() -> None:
    with pytest.raises(ValidationError):
        AdSetCreative(
            ad_set_name="hand-built",
            headlines=[_variant("description", "wrong list", 40)],
            primary_texts=[_variant("primary_text", "p", 125)],
            descriptions=[_variant("description", "d", 30)],
            concepts=[
                ConceptBrief(
                    format="image",
                    title="t",
                    visual_direction="v",
                    composition="c",
                    rationale="r",
                )
            ],
        )


def test_hand_built_ad_set_over_the_variant_cap_is_rejected() -> None:
    with pytest.raises(ValidationError):
        AdSetCreative(
            ad_set_name="hand-built",
            headlines=[_variant("headline", f"h{index}", 40) for index in range(6)],
            primary_texts=[_variant("primary_text", "p", 125)],
            descriptions=[_variant("description", "d", 30)],
            concepts=[
                ConceptBrief(
                    format="image",
                    title="t",
                    visual_direction="v",
                    composition="c",
                    rationale="r",
                )
            ],
        )


def test_hand_built_ad_set_within_the_limits_is_accepted() -> None:
    creative = AdSetCreative(
        ad_set_name="hand-built",
        headlines=[_variant("headline", "h" * 40, 40)],
        primary_texts=[_variant("primary_text", "p" * 125, 125)],
        descriptions=[_variant("description", "d" * 30, 30)],
        concepts=[
            ConceptBrief(
                format="video",
                title="t",
                visual_direction="v",
                composition="c",
                rationale="r",
                duration_seconds=15,
            )
        ],
    )
    assert creative.headlines[0].text == "h" * 40


def test_custom_limits_are_honoured_by_the_model_validator() -> None:
    """A tighter limit rejects copy that the defaults would have allowed."""
    variant = _variant("headline", "h" * 11, 10)
    with pytest.raises(ValidationError):
        AdSetCreative.model_validate(
            {
                "ad_set_name": "hand-built",
                "headlines": [variant],
                "primary_texts": [_variant("primary_text", "p", 125)],
                "descriptions": [_variant("description", "d", 30)],
                "concepts": [
                    ConceptBrief(
                        format="image",
                        title="t",
                        visual_direction="v",
                        composition="c",
                        rationale="r",
                    )
                ],
            },
            context={"limits": MetaCopyLimits(headline=10)},
        )


def test_a_copy_variant_defaults_its_original_length_to_its_own_length() -> None:
    variant = CopyVariant(field="headline", text="Book a tour")
    assert variant.truncated is False
    assert variant.original_length == len("Book a tour")


# --------------------------------------------------------------------------------------
# Concept duration rules
# --------------------------------------------------------------------------------------


def _concept(**overrides: object) -> dict[str, object]:
    payload: dict[str, object] = {
        "format": "image",
        "title": "Morning circle",
        "visual_direction": "Children on the rug, teacher at eye level.",
        "composition": "Wide frame, clear top third.",
        "rationale": "Cheap to reshoot and legible at feed size.",
    }
    payload.update(overrides)
    return payload


def test_an_image_concept_with_a_duration_is_rejected() -> None:
    with pytest.raises(ValidationError):
        ConceptBrief.model_validate(_concept(format="image", duration_seconds=15))


def test_a_video_concept_without_a_duration_is_rejected() -> None:
    with pytest.raises(ValidationError):
        ConceptBrief.model_validate(_concept(format="video"))


def test_a_video_concept_with_a_duration_is_accepted() -> None:
    concept = ConceptBrief.model_validate(_concept(format="video", duration_seconds=15))
    assert concept.duration_seconds == 15
    assert concept.format == "video"


def test_an_image_concept_without_a_duration_is_accepted() -> None:
    concept = ConceptBrief.model_validate(_concept())
    assert concept.duration_seconds is None


def test_concepts_carry_no_asset_or_url_fields() -> None:
    """A concept is text only: no field may invite an image URL, asset id or file path."""
    fields = set(ConceptBrief.model_fields)
    for forbidden in ("asset", "assets", "url", "image_url", "video_url", "path", "file", "bytes"):
        assert forbidden not in fields, forbidden


def test_a_concept_refuses_an_unknown_field() -> None:
    with pytest.raises(ValidationError):
        ConceptBrief.model_validate(_concept(image_url="https://example.test/a.png"))


def test_a_copy_variant_refuses_an_unknown_field() -> None:
    with pytest.raises(ValidationError):
        CopyVariant(field="headline", text="Book a tour", asset_url="https://example.test/a.png")
