"""Generator and rule-based planner behaviour, including acceptance criteria for WAY-114."""

from __future__ import annotations

from decimal import Decimal
from typing import Any

import pytest
from pydantic import ValidationError

from ads_pilot_engine.brief import (
    BriefError,
    BriefInputError,
    CampaignBrief,
    CampaignBriefInput,
    SplitError,
    generate_brief,
)
from ads_pilot_engine.brief.models import GeoInput

BLOCKS = ("objective", "budget_split", "bidding")


def test_daycare_fixture_objective_and_bidding(daycare_raw: dict[str, Any]) -> None:
    brief = generate_brief(daycare_raw)
    assert brief.objective.value == "OUTCOME_LEADS"
    assert brief.bidding.value == "LOWEST_COST_WITHOUT_CAP"
    assert brief.bidding.bid_amount is None


def test_daycare_fixture_budget_split_is_exact(daycare_raw: dict[str, Any]) -> None:
    brief = generate_brief(daycare_raw)
    assert brief.budget_split.weekly_cap == Decimal("250.00")
    assert brief.budget_split.weekly_total == Decimal("250.00")
    assert len(brief.budget_split.ad_sets) >= 2
    assert sum(ad_set.weekly_budget for ad_set in brief.budget_split.ad_sets) == Decimal("250.00")


def test_daycare_fixture_every_block_has_reasoning(daycare_raw: dict[str, Any]) -> None:
    brief = generate_brief(daycare_raw)
    assert brief.objective.reasoning
    assert brief.budget_split.reasoning
    assert brief.bidding.reasoning
    for ad_set in brief.budget_split.ad_sets:
        assert ad_set.reasoning
        assert ad_set.audience.reasoning


def test_daycare_fixture_is_rule_based_with_needs_jordan_warning(
    daycare_raw: dict[str, Any],
) -> None:
    brief = generate_brief(daycare_raw, llm=None)
    assert brief.generated_by == "rules"
    assert any("needs-jordan" in warning for warning in brief.warnings)


def test_min_weekly_leads_is_mentioned_in_reasoning(daycare_raw: dict[str, Any]) -> None:
    brief = generate_brief(daycare_raw)
    assert brief.input.min_weekly_leads == 5
    text = brief.objective.reasoning + brief.budget_split.reasoning
    assert "5" in text
    assert "lead" in text.lower()


def test_bidding_reasoning_mentions_the_conversion_event_blocker(
    daycare_raw: dict[str, Any],
) -> None:
    brief = generate_brief(daycare_raw)
    reasoning = brief.bidding.reasoning.lower()
    assert "cost cap" in reasoning or "cost_cap" in reasoning
    assert "conversion event" in reasoning


def test_objective_reasoning_names_the_meta_objective_source(daycare_raw: dict[str, Any]) -> None:
    brief = generate_brief(daycare_raw)
    assert "OUTCOME_LEADS" in brief.objective.reasoning
    assert "developers.facebook.com" in brief.objective.reasoning


def test_retargeting_placeholder_warning_is_present(daycare_raw: dict[str, Any]) -> None:
    brief = generate_brief(daycare_raw)
    assert any("placeholder" in warning for warning in brief.warnings)


def test_accepts_a_validated_model_instance(daycare_input: CampaignBriefInput) -> None:
    brief = generate_brief(daycare_input)
    assert isinstance(brief, CampaignBrief)
    assert brief.input is daycare_input


def test_input_round_trips_into_the_brief(daycare_raw: dict[str, Any]) -> None:
    brief = generate_brief(daycare_raw)
    assert isinstance(brief.input, CampaignBriefInput)
    assert brief.input.platform == "meta"
    assert brief.input.geo.center_label == daycare_raw["geo"]["center_label"]


# --------------------------------------------------------------------------------------
# SplitError vs ValidationError: the budget-error contract
# --------------------------------------------------------------------------------------

BUDGETS_BELOW_ONE_AD_SET = ["0.01", "0.02", "0.03", "5.00", "6.99"]


@pytest.mark.parametrize("budget", BUDGETS_BELOW_ONE_AD_SET)
def test_unfundable_budget_raises_split_error_not_validation_error(
    budget: str, minimal_raw: dict[str, Any]
) -> None:
    with pytest.raises(SplitError):
        generate_brief({**minimal_raw, "weekly_budget": budget})


@pytest.mark.parametrize("budget", BUDGETS_BELOW_ONE_AD_SET)
def test_unfundable_budget_error_is_catchable_as_brief_error(
    budget: str, minimal_raw: dict[str, Any]
) -> None:
    with pytest.raises(BriefError):
        generate_brief({**minimal_raw, "weekly_budget": budget})


@pytest.mark.parametrize("budget", BUDGETS_BELOW_ONE_AD_SET)
def test_unfundable_budget_never_leaks_a_validation_error(
    budget: str, minimal_raw: dict[str, Any]
) -> None:
    try:
        generate_brief({**minimal_raw, "weekly_budget": budget})
    except ValidationError as exc:  # pragma: no cover - the regression we are guarding
        pytest.fail(f"bare ValidationError leaked for budget {budget}: {exc}")
    except SplitError:
        pass


def test_minimum_fundable_budget_succeeds(minimal_raw: dict[str, Any]) -> None:
    brief = generate_brief({**minimal_raw, "weekly_budget": "7.00"})
    assert brief.budget_split.weekly_total == Decimal("7.00")


# --------------------------------------------------------------------------------------
# Sub-cent and invalid money through generate_brief (BriefInputError, not ValidationError)
# --------------------------------------------------------------------------------------

SUB_CENT_VALUES = ["0.004", 0.004, Decimal("0.004")]


@pytest.mark.parametrize("value", SUB_CENT_VALUES, ids=lambda v: f"{type(v).__name__}")
def test_sub_cent_weekly_budget_raises_brief_input_error(
    value: object, minimal_raw: dict[str, Any]
) -> None:
    with pytest.raises(BriefInputError):
        generate_brief({**minimal_raw, "weekly_budget": value})


@pytest.mark.parametrize("value", SUB_CENT_VALUES, ids=lambda v: f"{type(v).__name__}")
def test_sub_cent_radius_raises_brief_input_error(
    value: object, minimal_raw: dict[str, Any]
) -> None:
    raw = {**minimal_raw, "geo": {**minimal_raw["geo"], "radius": value}}
    with pytest.raises(BriefInputError):
        generate_brief(raw)


@pytest.mark.parametrize("value", [0, -1, "abc", True, "NaN", "0.00", None])
def test_invalid_money_raises_brief_input_error(value: object, minimal_raw: dict[str, Any]) -> None:
    with pytest.raises(BriefInputError):
        generate_brief({**minimal_raw, "weekly_budget": value})


@pytest.mark.parametrize("radius", ["60", "0.5"])
def test_out_of_range_radius_raises_brief_input_error(
    radius: str, minimal_raw: dict[str, Any]
) -> None:
    raw = {**minimal_raw, "geo": {**minimal_raw["geo"], "radius": radius}}
    with pytest.raises(BriefInputError):
        generate_brief(raw)


def test_brief_input_error_wraps_the_validation_error(minimal_raw: dict[str, Any]) -> None:
    with pytest.raises(BriefInputError) as info:
        generate_brief({**minimal_raw, "weekly_budget": "abc"})
    assert isinstance(info.value.errors, ValidationError)
    assert "weekly_budget" in str(info.value)


def test_error_message_is_readable(minimal_raw: dict[str, Any]) -> None:
    with pytest.raises(BriefInputError) as info:
        generate_brief({**minimal_raw, "weekly_budget": "0.004"})
    message = str(info.value)
    assert "invalid campaign brief input" in message
    assert "Traceback" not in message


def test_missing_required_field_raises_brief_input_error() -> None:
    with pytest.raises(BriefInputError):
        generate_brief({"weekly_budget": "250", "geo": {"center_label": "c", "radius": "10"}})


def test_unknown_field_raises_brief_input_error(minimal_raw: dict[str, Any]) -> None:
    with pytest.raises(BriefInputError):
        generate_brief({**minimal_raw, "unexpected": True})


# --------------------------------------------------------------------------------------
# Money normalization through the generator
# --------------------------------------------------------------------------------------


@pytest.mark.parametrize("value", ["250", 250, 250.0, Decimal("250")])
def test_weekly_budget_normalizes(value: object, minimal_raw: dict[str, Any]) -> None:
    brief = generate_brief({**minimal_raw, "weekly_budget": value})
    assert brief.input.weekly_budget == Decimal("250.00")
    assert brief.budget_split.weekly_total == Decimal("250.00")


def test_geo_is_carried_into_every_ad_set_audience(minimal_raw: dict[str, Any]) -> None:
    brief = generate_brief(minimal_raw)
    expected = GeoInput(center_label="Daycare Hub", radius="10", distance_unit="mile")
    for ad_set in brief.budget_split.ad_sets:
        assert ad_set.audience.geo == expected


def test_single_fundable_ad_set_warns(minimal_raw: dict[str, Any]) -> None:
    brief = generate_brief({**minimal_raw, "weekly_budget": "10.00"})
    assert len(brief.budget_split.ad_sets) == 1
    assert any("one ad set" in warning for warning in brief.warnings)
    assert brief.budget_split.weekly_total == Decimal("10.00")
