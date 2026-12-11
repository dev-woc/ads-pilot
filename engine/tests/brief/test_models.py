"""Model-level validation: money coercion, ranges and cross-field rules."""

from __future__ import annotations

from decimal import Decimal

import pytest
from pydantic import ValidationError

from ads_pilot_engine.brief.models import (
    AdSet,
    AudienceTargeting,
    BiddingStrategy,
    BudgetSplit,
    CampaignBriefInput,
    GeoInput,
)

SUB_CENT_VALUES = ["0.004", 0.004, Decimal("0.004")]
REJECTED_MONEY = [0, -1, "-0.01", "abc", True, "NaN", "Infinity", "0.00", "0.001", None]


def _raw(weekly_budget: object) -> dict[str, object]:
    return {
        "product_offer": "Daycare enrollment",
        "target_customer": "Parents of 0-5 year olds",
        "weekly_budget": weekly_budget,
        "goal": "minimize_cpa_leads",
        "geo": {"center_label": "Daycare Hub", "radius": "10"},
    }


# --------------------------------------------------------------------------------------
# Sub-cent values must fail through the single mode="before" validator, for every field
# and every input representation (str / float / Decimal).
# --------------------------------------------------------------------------------------


@pytest.mark.parametrize("value", SUB_CENT_VALUES, ids=lambda v: f"{type(v).__name__}")
def test_weekly_budget_sub_cent_rejected(value: object) -> None:
    with pytest.raises(ValidationError):
        CampaignBriefInput.model_validate(_raw(value))


@pytest.mark.parametrize("value", SUB_CENT_VALUES, ids=lambda v: f"{type(v).__name__}")
def test_geo_radius_sub_cent_rejected(value: object) -> None:
    with pytest.raises(ValidationError):
        GeoInput(center_label="Daycare Hub", radius=value)


@pytest.mark.parametrize("value", SUB_CENT_VALUES, ids=lambda v: f"{type(v).__name__}")
def test_bid_amount_sub_cent_rejected(value: object) -> None:
    with pytest.raises(ValidationError):
        BiddingStrategy(value="COST_CAP", bid_amount=value, reasoning="capped")


# --------------------------------------------------------------------------------------
# Other rejects
# --------------------------------------------------------------------------------------


@pytest.mark.parametrize("value", REJECTED_MONEY, ids=lambda v: repr(v))
def test_weekly_budget_rejects_invalid_money(value: object) -> None:
    with pytest.raises(ValidationError):
        CampaignBriefInput.model_validate(_raw(value))


@pytest.mark.parametrize("radius", ["60", "0.5", 60.0, Decimal("50.01")])
def test_radius_out_of_mile_range(radius: object) -> None:
    with pytest.raises(ValidationError):
        GeoInput(center_label="Daycare Hub", radius=radius)


@pytest.mark.parametrize("radius", ["0.5", "81"])
def test_radius_out_of_km_range(radius: str) -> None:
    with pytest.raises(ValidationError):
        GeoInput(center_label="Daycare Hub", radius=radius, distance_unit="kilometer")


def test_radius_bounds_are_inclusive_at_edges() -> None:
    assert GeoInput(center_label="c", radius="0.63").radius == Decimal("0.63")
    assert GeoInput(center_label="c", radius="50").radius == Decimal("50.00")
    assert GeoInput(center_label="c", radius="1", distance_unit="kilometer").radius == Decimal(
        "1.00"
    )
    assert GeoInput(center_label="c", radius="80", distance_unit="kilometer").radius == Decimal(
        "80.00"
    )


# --------------------------------------------------------------------------------------
# Normalization
# --------------------------------------------------------------------------------------


@pytest.mark.parametrize("value", ["250", 250, 250.0, Decimal("250"), "250.00"])
def test_money_normalizes_to_two_decimals(value: object) -> None:
    parsed = CampaignBriefInput.model_validate(_raw(value))
    assert parsed.weekly_budget == Decimal("250.00")
    assert parsed.weekly_budget.as_tuple().exponent == -2


def test_money_never_becomes_float() -> None:
    parsed = CampaignBriefInput.model_validate(_raw(250.0))
    assert isinstance(parsed.weekly_budget, Decimal)


# --------------------------------------------------------------------------------------
# Cross-field rules
# --------------------------------------------------------------------------------------


def test_budget_split_requires_at_least_one_ad_set() -> None:
    with pytest.raises(ValidationError):
        BudgetSplit(weekly_cap="250", ad_sets=[], reasoning="empty")


def test_budget_split_rejects_over_cap_total(daycare_input) -> None:
    ad_set = AdSet(
        name="too-big",
        audience=AudienceTargeting(geo=daycare_input.geo, reasoning="helper audience"),
        weekly_budget="300",
        reasoning="x",
    )
    with pytest.raises(ValidationError):
        BudgetSplit(weekly_cap="250", ad_sets=[ad_set], reasoning="over")


def test_audience_rejects_inverted_age_range(daycare_input) -> None:
    with pytest.raises(ValidationError):
        AudienceTargeting(age_min=45, age_max=30, geo=daycare_input.geo, reasoning="inverted ages")


def test_audience_age_bounds() -> None:
    geo = GeoInput(center_label="c", radius="10")
    with pytest.raises(ValidationError):
        AudienceTargeting(age_min=12, age_max=65, geo=geo, reasoning="too young")
    with pytest.raises(ValidationError):
        AudienceTargeting(age_min=18, age_max=66, geo=geo, reasoning="too old")
    assert AudienceTargeting(age_min=13, age_max=65, geo=geo, reasoning="ok").age_min == 13


def test_capped_bidding_requires_bid_amount() -> None:
    for strategy in ("LOWEST_COST_WITH_BID_CAP", "COST_CAP"):
        with pytest.raises(ValidationError):
            BiddingStrategy(value=strategy, reasoning="capped")


def test_uncapped_bidding_forbids_bid_amount() -> None:
    with pytest.raises(ValidationError):
        BiddingStrategy(value="LOWEST_COST_WITHOUT_CAP", bid_amount="2.00", reasoning="uncapped")
    assert BiddingStrategy(value="LOWEST_COST_WITHOUT_CAP", reasoning="uncapped").bid_amount is None


def test_unknown_bidding_value_rejected() -> None:
    with pytest.raises(ValidationError):
        BiddingStrategy(value="TARGET_COST", reasoning="deprecated in v9")


def test_unknown_objective_value_rejected() -> None:
    from ads_pilot_engine.brief.models import Objective

    with pytest.raises(ValidationError):
        Objective(value="CONVERSIONS", reasoning="legacy objective being replaced")


def test_extra_fields_are_forbidden() -> None:
    with pytest.raises(ValidationError):
        CampaignBriefInput.model_validate({**_raw("250"), "surprise": 1})


def test_models_are_frozen(daycare_input) -> None:
    with pytest.raises(ValidationError):
        daycare_input.weekly_budget = Decimal("1.00")


def test_derived_daily_budget_is_weekly_over_seven(daycare_input) -> None:
    ad_set = AdSet(
        name="x",
        audience=AudienceTargeting(geo=daycare_input.geo, reasoning="r"),
        weekly_budget="70",
        reasoning="r",
    )
    assert ad_set.daily_budget == Decimal("10.00")


def test_min_weekly_leads_must_be_positive() -> None:
    with pytest.raises(ValidationError):
        CampaignBriefInput.model_validate({**_raw("250"), "min_weekly_leads": 0})
    parsed = CampaignBriefInput.model_validate({**_raw("250"), "min_weekly_leads": 5})
    assert parsed.min_weekly_leads == 5
