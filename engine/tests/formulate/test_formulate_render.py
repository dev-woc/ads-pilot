"""``format_markdown`` renders the whole draft: the brief, then the creative, then warnings.

The brief half is the brief CLI's own renderer, reused rather than reimplemented, so these
tests focus on the creative half and on what the combined document must *not* say: the length
figures are recommended lengths, never hard platform caps, and no invented figure appears.
No network anywhere.
"""

from __future__ import annotations

from typing import Any

import pytest

from ads_pilot_engine.brief.__main__ import format_markdown as format_brief_markdown
from ads_pilot_engine.creative.limits import MetaCopyLimits
from ads_pilot_engine.formulate import CampaignFormulation, format_markdown, formulate


@pytest.fixture
def markdown(daycare_formulation: CampaignFormulation) -> str:
    return format_markdown(daycare_formulation)


def test_both_top_level_sections_are_present(markdown: str) -> None:
    assert "# Campaign brief" in markdown
    assert "# Ad creative" in markdown


def test_the_brief_half_is_the_brief_cli_rendering(
    markdown: str, daycare_formulation: CampaignFormulation
) -> None:
    """Reused, not copied: the export starts with exactly what the brief CLI prints."""
    assert markdown.startswith(format_brief_markdown(daycare_formulation.brief).rstrip("\n"))


def test_the_creative_section_comes_after_the_brief(markdown: str) -> None:
    assert markdown.index("# Campaign brief") < markdown.index("# Ad creative")


def test_every_ad_set_name_appears(markdown: str, expected_ad_set_names: list[str]) -> None:
    for name in expected_ad_set_names:
        assert f"## {name}" in markdown


def test_every_headline_text_appears(
    markdown: str, daycare_formulation: CampaignFormulation
) -> None:
    for ad_set in daycare_formulation.creative.ad_sets:
        for variant in ad_set.headlines:
            assert variant.text in markdown


def test_every_primary_text_and_description_appears(
    markdown: str, daycare_formulation: CampaignFormulation
) -> None:
    for ad_set in daycare_formulation.creative.ad_sets:
        for variant in [*ad_set.primary_texts, *ad_set.descriptions]:
            assert variant.text in markdown


def test_copy_is_rendered_as_numbered_lists(markdown: str) -> None:
    assert "\n1. " in markdown
    assert "\n2. " in markdown


# --- limits are read from the formulation, never hard-coded -------------------


def test_default_limits_are_shown_from_the_formulation(
    markdown: str, daycare_formulation: CampaignFormulation
) -> None:
    limits = daycare_formulation.creative.limits
    assert f"recommended max length: {limits.headline} characters" in markdown
    assert f"recommended max length: {limits.primary_text} characters" in markdown
    assert f"recommended max length: {limits.description} characters" in markdown


def test_a_custom_headline_limit_is_shown_as_itself(
    daycare_raw: dict[str, Any], default_limits: MetaCopyLimits
) -> None:
    """The figure comes from ``f.creative.limits``, not from a default baked into the renderer."""
    formulation = formulate(
        daycare_raw, llm=None, limits=MetaCopyLimits(headline=27, primary_text=200, description=30)
    )
    rendered = format_markdown(formulation)
    assert "recommended max length: 27 characters" in rendered
    # The default headline figure must not be shown for a formulation that overrode it.
    assert default_limits.headline != 27
    assert f"recommended max length: {default_limits.headline} characters" not in rendered


def test_the_limit_shown_is_the_one_enforced(daycare_raw: dict[str, Any]) -> None:
    formulation = formulate(daycare_raw, llm=None, limits=MetaCopyLimits(headline=20))
    rendered = format_markdown(formulation)
    assert "recommended max length: 20 characters" in rendered
    for ad_set in formulation.creative.ad_sets:
        for variant in ad_set.headlines:
            assert len(variant.text) <= 20


def test_limits_are_worded_as_recommendations_not_hard_caps(markdown: str) -> None:
    """These are the lengths past which Meta cuts text off, not platform limits."""
    assert "recommended max length" in markdown
    assert "hard limit" not in markdown


def test_no_invented_hard_maximum_is_asserted(markdown: str) -> None:
    """Meta's technical primary-text maximum is 63,206, never "~3,000"; neither is quoted here."""
    assert "3,000" not in markdown
    assert "3000" not in markdown
    assert "63,206" not in markdown


# --- truncated variants -------------------------------------------------------


def test_truncated_variants_state_the_original_length(
    markdown: str, daycare_formulation: CampaignFormulation
) -> None:
    truncated = [
        variant
        for ad_set in daycare_formulation.creative.ad_sets
        for variant in ad_set.headlines
        if variant.truncated
    ]
    assert truncated
    for variant in truncated:
        assert f"(truncated from {variant.original_length} chars)" in markdown


def test_untruncated_variants_are_not_marked(
    markdown: str, daycare_formulation: CampaignFormulation
) -> None:
    for ad_set in daycare_formulation.creative.ad_sets:
        for variant in ad_set.descriptions:
            assert not variant.truncated
            assert f"{variant.text} (truncated from" not in markdown


def test_nothing_is_marked_truncated_when_limits_are_wide(
    daycare_raw: dict[str, Any], wide_limits: MetaCopyLimits
) -> None:
    rendered = format_markdown(formulate(daycare_raw, llm=None, limits=wide_limits))
    assert "(truncated from" not in rendered


# --- concepts -----------------------------------------------------------------


def test_concepts_are_listed_for_every_ad_set(markdown: str) -> None:
    assert markdown.count("**Concepts**:") == 3


def test_concepts_show_format_title_and_rationale(
    markdown: str, daycare_formulation: CampaignFormulation
) -> None:
    for ad_set in daycare_formulation.creative.ad_sets:
        for concept in ad_set.concepts:
            assert concept.title in markdown
            assert concept.rationale in markdown
            assert f"`{concept.format}`" in markdown


def test_concepts_show_visual_direction_and_composition(
    markdown: str, daycare_formulation: CampaignFormulation
) -> None:
    for ad_set in daycare_formulation.creative.ad_sets:
        for concept in ad_set.concepts:
            assert concept.visual_direction in markdown
            assert concept.composition in markdown


def test_concepts_show_on_screen_text_when_present(
    markdown: str, daycare_formulation: CampaignFormulation
) -> None:
    for ad_set in daycare_formulation.creative.ad_sets:
        for concept in ad_set.concepts:
            assert concept.on_screen_text is not None
            assert f"On-screen text: {concept.on_screen_text}" in markdown


def test_video_concepts_show_their_duration(
    markdown: str, daycare_formulation: CampaignFormulation
) -> None:
    videos = [
        concept
        for ad_set in daycare_formulation.creative.ad_sets
        for concept in ad_set.concepts
        if concept.format == "video"
    ]
    assert videos
    for concept in videos:
        assert f"Duration: {concept.duration_seconds} seconds" in markdown


def test_image_concepts_show_no_duration(
    markdown: str, daycare_formulation: CampaignFormulation
) -> None:
    """An image concept has no ``duration_seconds``: exactly the video concepts show one."""
    videos = [
        concept
        for ad_set in daycare_formulation.creative.ad_sets
        for concept in ad_set.concepts
        if concept.format == "video"
    ]
    images = [
        concept
        for ad_set in daycare_formulation.creative.ad_sets
        for concept in ad_set.concepts
        if concept.format == "image"
    ]
    assert images
    assert videos
    assert markdown.count("- Duration:") == len(videos)


# --- warnings and footer -------------------------------------------------------


def test_combined_warnings_are_listed(
    markdown: str, daycare_formulation: CampaignFormulation
) -> None:
    assert "## Warnings" in markdown
    for warning in daycare_formulation.warnings:
        assert f"- {warning}" in markdown


def test_the_combined_warnings_section_is_last(
    markdown: str, daycare_formulation: CampaignFormulation
) -> None:
    """The *last* ``## Warnings`` section is the combined one, after every ad set.

    There are two: the reused brief renderer emits its own for the brief half, and the spec
    requires a combined section at the end. The combined one is the richer of the two - it is
    the only place the creative warnings appear.
    """
    combined = markdown.rindex("## Warnings")
    assert combined > markdown.rindex("## retargeting-placeholder")
    assert markdown[combined:].count("\n- ") == len(daycare_formulation.warnings)


def test_the_combined_warnings_section_carries_creative_warnings(
    markdown: str, daycare_formulation: CampaignFormulation
) -> None:
    """The brief half's own section cannot carry these: they come from the creative half."""
    combined = markdown[markdown.rindex("## Warnings") :]
    creative_warnings = [
        w for w in daycare_formulation.warnings if w not in daycare_formulation.brief.warnings
    ]
    assert creative_warnings
    for warning in creative_warnings:
        assert f"- {warning}" in combined


def test_no_combined_warning_section_when_there_are_no_warnings(
    daycare_formulation: CampaignFormulation,
) -> None:
    """Dropping the merged list drops the trailing section; the brief half keeps its own."""
    quiet = daycare_formulation.model_copy(
        update={
            "warnings": [],
            "brief": daycare_formulation.brief.model_copy(update={"warnings": []}),
        }
    )
    rendered = format_markdown(quiet)
    sections = [line for line in rendered.splitlines() if line.strip() == "## Warnings"]
    assert sections == []


def test_the_footer_says_nothing_was_published(
    markdown: str, daycare_formulation: CampaignFormulation
) -> None:
    assert "manual entry into Ads Manager" in markdown
    assert "Nothing was published" in markdown


def test_the_footer_is_the_last_thing_in_the_document(markdown: str) -> None:
    lines = [line for line in markdown.rstrip("\n").splitlines() if line.strip()]
    assert "Nothing was published" in lines[-1]


def test_the_document_ends_with_a_newline(markdown: str) -> None:
    assert markdown.endswith("\n")


def test_the_export_never_claims_to_have_moved_budget_or_published(
    markdown: str,
) -> None:
    """A drafting tool: the only mention of publishing is the denial in the footer."""
    assert markdown.count("publish") == 1
    assert markdown.count("Nothing was published") == 1


# --- determinism ---------------------------------------------------------------


def test_rendering_is_deterministic(daycare_raw: dict[str, Any]) -> None:
    assert format_markdown(formulate(daycare_raw, llm=None)) == format_markdown(
        formulate(daycare_raw, llm=None)
    )


def test_the_briefs_own_limits_text_still_renders_unchanged(
    markdown: str, daycare_formulation: CampaignFormulation
) -> None:
    """The reused brief renderer keeps its table and objective line intact."""
    assert "## Objective" in markdown
    assert "## Budget split" in markdown
    assert "`OUTCOME_LEADS`" in markdown
    assert f"**Weekly cap**: ${daycare_formulation.brief.budget_split.weekly_cap}" in markdown
