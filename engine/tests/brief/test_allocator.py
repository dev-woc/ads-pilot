"""Allocator: exact integer-cent splits, minimum enforcement, and SplitError behaviour."""

from __future__ import annotations

from decimal import Decimal

import pytest

from ads_pilot_engine.brief import MIN_AD_SET_WEEKLY, Proposal, SplitError, allocate
from ads_pilot_engine.brief.models import AudienceTargeting, GeoInput


@pytest.fixture
def geo() -> GeoInput:
    return GeoInput(center_label="Daycare Hub", radius="10")


def _proposal(name: str, weight: str, geo: GeoInput) -> Proposal:
    return Proposal(
        name=name,
        audience=AudienceTargeting(geo=geo, reasoning="test"),
        weight=Decimal(weight),
        reasoning=f"reasoning for {name}",
    )


def _proposals(weights: dict[str, str], geo: GeoInput) -> list[Proposal]:
    return [_proposal(name, weight, geo) for name, weight in weights.items()]


BUDGETS_THAT_CANNOT_FUND_ONE_AD_SET = ["0.01", "0.02", "0.03", "5.00", "6.99"]


@pytest.mark.parametrize("budget", BUDGETS_THAT_CANNOT_FUND_ONE_AD_SET)
def test_budget_below_minimum_raises_split_error(budget: str, geo: GeoInput) -> None:
    with pytest.raises(SplitError):
        allocate(Decimal(budget), _proposals({"a": "50", "b": "35", "c": "15"}, geo))


@pytest.mark.parametrize("budget", BUDGETS_THAT_CANNOT_FUND_ONE_AD_SET)
def test_below_minimum_never_returns_a_split(budget: str, geo: GeoInput) -> None:
    """The first-retry bug: a zero/empty BudgetSplit must never be built."""
    with pytest.raises(SplitError):
        result = allocate(Decimal(budget), _proposals({"a": "1"}, geo))
        pytest.fail(f"got a split instead of an error: {result!r}")


def test_exact_minimum_funds_exactly_one_ad_set(geo: GeoInput) -> None:
    split = allocate(MIN_AD_SET_WEEKLY, _proposals({"a": "50", "b": "35", "c": "15"}, geo))
    assert len(split.ad_sets) == 1
    assert split.weekly_total == MIN_AD_SET_WEEKLY


@pytest.mark.parametrize("budget", ["250", "250.00", "100", "99.99", "7.00", "1234.56", "1000000"])
def test_split_sums_to_the_cap_exactly(budget: str, geo: GeoInput) -> None:
    split = allocate(Decimal(budget), _proposals({"a": "50", "b": "35", "c": "15"}, geo))
    assert split.weekly_total == Decimal(budget)
    assert split.weekly_total <= split.weekly_cap


@pytest.mark.parametrize(
    "weights",
    [
        {"a": "1", "b": "1", "c": "1"},
        {"a": "7", "b": "3"},
        {"a": "33.33", "b": "33.33", "c": "33.34"},
    ],
)
def test_split_is_exact_for_awkward_weights(weights: dict[str, str], geo: GeoInput) -> None:
    split = allocate(Decimal("250"), _proposals(weights, geo))
    assert split.weekly_total == Decimal("250.00")
    assert all(ad_set.weekly_budget >= MIN_AD_SET_WEEKLY for ad_set in split.ad_sets)


def test_every_share_is_whole_cents(geo: GeoInput) -> None:
    split = allocate(Decimal("250"), _proposals({"a": "50", "b": "35", "c": "15"}, geo))
    for ad_set in split.ad_sets:
        assert ad_set.weekly_budget.as_tuple().exponent == -2


def test_weights_produce_proportional_shares(geo: GeoInput) -> None:
    split = allocate(Decimal("250"), _proposals({"a": "50", "b": "35", "c": "15"}, geo))
    by_name = {ad_set.name: ad_set.weekly_budget for ad_set in split.ad_sets}
    assert by_name["a"] == Decimal("125.00")
    assert by_name["b"] == Decimal("87.50")
    assert by_name["c"] == Decimal("37.50")


def test_lowest_weight_ad_set_is_dropped_when_unfundable(geo: GeoInput) -> None:
    # $20 over 90/9/1 leaves the 1-weight ad set at $0.20, well under the minimum.
    split = allocate(Decimal("20"), _proposals({"big": "90", "mid": "9", "tiny": "1"}, geo))
    names = [ad_set.name for ad_set in split.ad_sets]
    assert "tiny" not in names
    assert split.weekly_total == Decimal("20.00")
    assert all(ad_set.weekly_budget >= MIN_AD_SET_WEEKLY for ad_set in split.ad_sets)


def test_dropping_is_reported_in_reasoning(geo: GeoInput) -> None:
    split = allocate(Decimal("20"), _proposals({"big": "90", "mid": "9", "tiny": "1"}, geo))
    assert "dropped" in split.reasoning


def test_no_proposals_raises_split_error(geo: GeoInput) -> None:
    with pytest.raises(SplitError):
        allocate(Decimal("250"), [])


def test_non_positive_weight_raises_split_error(geo: GeoInput) -> None:
    with pytest.raises(SplitError):
        allocate(Decimal("250"), [_proposal("a", "0", geo)])


def test_split_error_is_a_brief_error(geo: GeoInput) -> None:
    from ads_pilot_engine.brief import BriefError

    with pytest.raises(BriefError):
        allocate(Decimal("0.01"), _proposals({"a": "1"}, geo))


def test_daily_total_is_derived_only(geo: GeoInput) -> None:
    split = allocate(Decimal("70"), _proposals({"a": "50", "b": "35", "c": "15"}, geo))
    assert split.weekly_total == Decimal("70.00")
    assert split.daily_total == Decimal("10.00")
