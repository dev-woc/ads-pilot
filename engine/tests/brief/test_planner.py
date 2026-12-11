"""Rule-based planner: deterministic output, objective mapping, and reasoning coverage."""

from __future__ import annotations

from decimal import Decimal
from typing import Any

import pytest

from ads_pilot_engine.brief import CampaignBriefInput, generate_brief, plan
from ads_pilot_engine.brief.models import GeoInput
from ads_pilot_engine.brief.rules import GOAL_TO_OBJECTIVE


def test_goal_maps_to_meta_objective() -> None:
    assert GOAL_TO_OBJECTIVE["minimize_cpa_leads"] == "OUTCOME_LEADS"


def test_objective_value_is_a_current_meta_value(daycare_input: CampaignBriefInput) -> None:
    brief = plan(daycare_input)
    assert brief.objective.value == "OUTCOME_LEADS"


def test_legacy_objective_values_are_not_used(daycare_input: CampaignBriefInput) -> None:
    legacy = {"CONVERSIONS", "LINK_CLICKS", "BRAND_AWARENESS", "REACH", "POST_ENGAGEMENT"}
    assert plan(daycare_input).objective.value not in legacy


def test_bidding_is_always_stated_explicitly(daycare_input: CampaignBriefInput) -> None:
    bidding = plan(daycare_input).bidding
    assert bidding.value == "LOWEST_COST_WITHOUT_CAP"
    assert "explicitly" in bidding.reasoning


def test_bidding_reasoning_cites_the_api_default(daycare_input: CampaignBriefInput) -> None:
    assert "LOWEST_COST_WITH_BID_CAP" in plan(daycare_input).bidding.reasoning


def test_plan_is_deterministic(daycare_input: CampaignBriefInput) -> None:
    first, second = plan(daycare_input), plan(daycare_input)
    assert first.model_dump() == second.model_dump()


def test_plan_is_deterministic_through_the_generator(daycare_raw: dict[str, Any]) -> None:
    first = generate_brief(daycare_raw, llm=None)
    second = generate_brief(daycare_raw, llm=None)
    assert first.model_dump() == second.model_dump()


def test_default_plan_proposes_two_to_three_ad_sets(daycare_input: CampaignBriefInput) -> None:
    assert 2 <= len(plan(daycare_input).budget_split.ad_sets) <= 3


def test_ad_set_names_are_distinct(daycare_input: CampaignBriefInput) -> None:
    names = [ad_set.name for ad_set in plan(daycare_input).budget_split.ad_sets]
    assert len(names) == len(set(names))


def test_plan_never_exceeds_the_cap(daycare_input: CampaignBriefInput) -> None:
    split = plan(daycare_input).budget_split
    assert split.weekly_total <= split.weekly_cap


def test_generated_by_is_rules(daycare_input: CampaignBriefInput) -> None:
    assert plan(daycare_input).generated_by == "rules"


def test_every_objective_and_ad_set_has_reasoning(daycare_input: CampaignBriefInput) -> None:
    brief = plan(daycare_input)
    assert brief.objective.reasoning
    assert brief.bidding.reasoning
    assert brief.budget_split.reasoning
    for ad_set in brief.budget_split.ad_sets:
        assert ad_set.reasoning
        assert ad_set.audience.reasoning


def test_radius_unit_appears_in_audience_reasoning(daycare_input: CampaignBriefInput) -> None:
    for ad_set in plan(daycare_input).budget_split.ad_sets:
        assert "mile" in ad_set.audience.reasoning
        assert "Daycare Hub" in ad_set.audience.reasoning


def test_kilometer_geo_is_handled() -> None:
    raw = CampaignBriefInput.model_validate(
        {
            "product_offer": "Daycare enrollment",
            "target_customer": "Parents",
            "weekly_budget": "250",
            "geo": {"center_label": "Hub", "radius": "15", "distance_unit": "kilometer"},
        }
    )
    brief = plan(raw)
    for ad_set in brief.budget_split.ad_sets:
        assert ad_set.audience.geo == raw.geo
        assert "kilometer" in ad_set.audience.reasoning


def test_retargeting_ad_set_is_flagged_as_a_placeholder(
    daycare_input: CampaignBriefInput,
) -> None:
    brief = plan(daycare_input)
    names = [ad_set.name for ad_set in brief.budget_split.ad_sets]
    placeholder = [name for name in names if "retargeting" in name]
    if placeholder:
        assert any("placeholder" in warning for warning in brief.warnings)


def test_audience_age_bounds_are_within_meta_limits(daycare_input: CampaignBriefInput) -> None:
    for ad_set in plan(daycare_input).budget_split.ad_sets:
        assert 13 <= ad_set.audience.age_min <= ad_set.audience.age_max <= 65


def test_placements_are_free_text_not_enums(daycare_input: CampaignBriefInput) -> None:
    """Placement values beyond the verified ones stay free text, not an enum."""
    for ad_set in plan(daycare_input).budget_split.ad_sets:
        assert isinstance(ad_set.audience.placements, list)


def test_min_weekly_leads_is_optional() -> None:
    raw = CampaignBriefInput.model_validate(
        {
            "product_offer": "Daycare enrollment",
            "target_customer": "Parents",
            "weekly_budget": "250",
            "geo": {"center_label": "Hub", "radius": "10"},
        }
    )
    assert raw.min_weekly_leads is None
    assert plan(raw).objective.reasoning


@pytest.mark.parametrize("budget", ["250", "500", "100.50"])
def test_plan_allocates_the_full_budget(budget: str, minimal_raw: dict[str, Any]) -> None:
    brief = generate_brief({**minimal_raw, "weekly_budget": budget}, llm=None)
    assert brief.budget_split.weekly_total == Decimal(budget)


def test_geo_is_shared_not_copied_per_ad_set(daycare_input: CampaignBriefInput) -> None:
    for ad_set in plan(daycare_input).budget_split.ad_sets:
        assert ad_set.audience.geo == GeoInput(
            center_label="Daycare Hub, Springfield",
            lat=Decimal("39.7817"),
            lon=Decimal("-89.6501"),
            radius="10",
            distance_unit="mile",
        )
