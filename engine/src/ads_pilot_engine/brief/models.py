"""Pydantic models for the campaign brief. All money is :class:`decimal.Decimal`, never float.

Money coercion is deliberately a **single** ``mode="before"`` validator so that every
rejected value (str, float, Decimal, bool, NaN, zero, sub-cent) fails through the same
path and produces the same ``ValidationError`` shape.
"""

from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Annotated, Any, Literal

from pydantic import (
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    computed_field,
    model_validator,
)

__all__ = [
    "AdSet",
    "AudienceTargeting",
    "BiddingStrategy",
    "BudgetSplit",
    "CampaignBrief",
    "CampaignBriefInput",
    "GeoInput",
    "Money",
    "Objective",
]

_CENT = Decimal("0.01")


def _coerce_money(value: Any) -> Decimal:
    """Coerce to a positive, 2dp :class:`Decimal` or raise ``ValueError``.

    Order matters: bool rejected first (``bool`` is an ``int`` subclass), then the
    conversion, then NaN/Inf, then ``<= 0``, then quantization, then a re-check that
    quantization did not round the value down to ``0.00`` (so ``0.004`` is rejected
    rather than silently becoming ``0.00``).
    """
    if isinstance(value, bool):
        raise ValueError(f"money value must be a number, not a boolean: {value!r}")
    if isinstance(value, Decimal):
        amount = value
    elif isinstance(value, (int, float)):
        amount = Decimal(str(value))
    elif isinstance(value, str):
        try:
            amount = Decimal(value.strip())
        except InvalidOperation as exc:
            raise ValueError(f"money value is not a valid number: {value!r}") from exc
    else:
        raise ValueError(f"money value must be a number, got {type(value).__name__}: {value!r}")

    if not amount.is_finite():
        raise ValueError(f"money value must be finite, got {value!r}")
    if amount <= 0:
        raise ValueError(f"money value must be greater than zero, got {value!r}")

    try:
        quantized = amount.quantize(_CENT, rounding=ROUND_HALF_UP)
    except InvalidOperation as exc:  # pragma: no cover - extreme magnitudes only
        raise ValueError(f"money value {value!r} is too large or too precise to quantize") from exc

    if quantized <= 0:
        raise ValueError(f"money value {value!r} is below the minimum of {_CENT} (rounds to 0.00)")
    return quantized


Money = Annotated[Decimal, BeforeValidator(_coerce_money)]


class _BriefModel(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")


class GeoInput(_BriefModel):
    """Local targeting radius around a labelled center.

    Radius limits (0.63-50 miles, 1-80 km) come from the Meta basic-targeting
    reference: https://developers.facebook.com/docs/marketing-api/audiences/reference/basic-targeting
    """

    center_label: str = Field(min_length=1)
    lat: Decimal | None = None
    lon: Decimal | None = None
    radius: Money
    distance_unit: Literal["mile", "kilometer"] = "mile"

    @model_validator(mode="after")
    def _check_radius_range(self) -> GeoInput:
        if self.distance_unit == "mile":
            low, high, unit = Decimal("0.63"), Decimal("50"), "miles"
        else:
            low, high, unit = Decimal("1"), Decimal("80"), "kilometers"
        if not (low <= self.radius <= high):
            raise ValueError(f"radius {self.radius} is outside Meta's {low}-{high} {unit} range")
        return self


ObjectiveValue = Literal[
    "OUTCOME_LEADS",
    "OUTCOME_TRAFFIC",
    "OUTCOME_AWARENESS",
    "OUTCOME_ENGAGEMENT",
    "OUTCOME_SALES",
    "OUTCOME_APP_PROMOTION",
]
BiddingValue = Literal[
    "LOWEST_COST_WITHOUT_CAP",
    "LOWEST_COST_WITH_BID_CAP",
    "COST_CAP",
    "LOWEST_COST_WITH_MIN_ROAS",
]


class Objective(_BriefModel):
    value: ObjectiveValue
    reasoning: str = Field(min_length=1)


class AudienceTargeting(_BriefModel):
    age_min: int = Field(default=18, ge=13)
    age_max: int = Field(default=65, le=65)
    # Free-text: Meta's docs do not enumerate the accepted gender/placement values
    # in the pages used for this issue, so they are not validated as enums.
    genders: list[str] = Field(default_factory=list)
    interests: list[str] = Field(default_factory=list)
    placements: list[str] = Field(default_factory=list)
    geo: GeoInput
    reasoning: str = Field(min_length=1)

    @model_validator(mode="after")
    def _check_age_range(self) -> AudienceTargeting:
        if self.age_min > self.age_max:
            raise ValueError(f"age_min {self.age_min} is greater than age_max {self.age_max}")
        return self


class AdSet(_BriefModel):
    name: str = Field(min_length=1)
    audience: AudienceTargeting
    weekly_budget: Money
    reasoning: str = Field(min_length=1)

    @computed_field  # type: ignore[prop-decorator]
    @property
    def daily_budget(self) -> Decimal:
        """Weekly budget / 7, quantized to cents (display only)."""
        return (self.weekly_budget / 7).quantize(_CENT, rounding=ROUND_HALF_UP)


class BudgetSplit(_BriefModel):
    weekly_cap: Money
    ad_sets: list[AdSet] = Field(min_length=1)
    reasoning: str = Field(min_length=1)

    @model_validator(mode="after")
    def _check_within_cap(self) -> BudgetSplit:
        total = sum((ad_set.weekly_budget for ad_set in self.ad_sets), Decimal("0.00"))
        if total > self.weekly_cap:
            raise ValueError(f"ad set budgets total {total}, over the {self.weekly_cap} weekly cap")
        return self

    @computed_field  # type: ignore[prop-decorator]
    @property
    def weekly_total(self) -> Decimal:
        return sum((ad_set.weekly_budget for ad_set in self.ad_sets), Decimal("0.00"))

    @computed_field  # type: ignore[prop-decorator]
    @property
    def daily_total(self) -> Decimal:
        """Weekly total / 7, quantized to cents (display only)."""
        return (self.weekly_total / 7).quantize(_CENT, rounding=ROUND_HALF_UP)


class BiddingStrategy(_BriefModel):
    value: BiddingValue
    bid_amount: Money | None = None
    reasoning: str = Field(min_length=1)

    @model_validator(mode="after")
    def _check_bid_amount(self) -> BiddingStrategy:
        capped = ("LOWEST_COST_WITH_BID_CAP", "COST_CAP")
        if self.value in capped and self.bid_amount is None:
            raise ValueError(f"bid_amount is required for bidding strategy {self.value}")
        if self.value == "LOWEST_COST_WITHOUT_CAP" and self.bid_amount is not None:
            raise ValueError("bid_amount is not allowed for LOWEST_COST_WITHOUT_CAP")
        # LOWEST_COST_WITH_MIN_ROAS is left unconstrained: the Meta bid-strategy
        # reference used here does not state whether it takes bid_amount.
        return self


class CampaignBriefInput(_BriefModel):
    product_offer: str = Field(min_length=1)
    target_customer: str = Field(min_length=1)
    weekly_budget: Money
    goal: Literal["minimize_cpa_leads"] = "minimize_cpa_leads"
    min_weekly_leads: int | None = Field(default=None, ge=1)
    geo: GeoInput
    platform: Literal["meta"] = "meta"


class CampaignBrief(_BriefModel):
    input: CampaignBriefInput
    objective: Objective
    budget_split: BudgetSplit
    bidding: BiddingStrategy
    generated_by: Literal["rules", "llm"]
    warnings: list[str] = Field(default_factory=list)
