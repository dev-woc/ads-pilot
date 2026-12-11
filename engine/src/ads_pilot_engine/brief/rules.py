"""Deterministic (rule-based) campaign planner. No I/O, no network.

The plan follows ``docs/PRD.md`` v2 section 2: goal is minimise CPA on qualified leads,
weekly budget is the source of truth, and the lead-conversion event is still an open
blocker so capped bidding is not yet justified.
"""

from __future__ import annotations

from decimal import Decimal

from .allocator import Proposal, allocate
from .models import (
    AudienceTargeting,
    BiddingStrategy,
    CampaignBrief,
    CampaignBriefInput,
    Objective,
)

__all__ = ["GOAL_TO_OBJECTIVE", "PLACEHOLDER_WARNING", "drop_warning", "plan"]

GOAL_TO_OBJECTIVE = {"minimize_cpa_leads": "OUTCOME_LEADS"}

PLACEHOLDER_WARNING = (
    "A retargeting ad set is a placeholder: no lead-tracking pixel or server-side conversion "
    "event is confirmed yet, so warm audiences cannot be built until daycare-hub wires one up "
    "(docs/PRD.md section 2 blocker)."
)


def drop_warning(proposed: int, kept: int) -> str:
    """Warning text for ad sets the allocator could not fund; empty when none were dropped."""
    if kept >= proposed:
        return ""
    return (
        f"{proposed - kept} proposed ad set(s) were dropped because the weekly budget could "
        "not fund them at the platform minimum."
    )


# Relative weights for the default three-ad-set split.
WEIGHT_BROAD = Decimal("50")
WEIGHT_INTERESTS = Decimal("35")
WEIGHT_RETARGETING = Decimal("15")

_NO_CONVERSION_HISTORY = (
    "No lead-conversion history exists yet for this account, so any cost cap would be a "
    "guess; LOWEST_COST_WITHOUT_CAP lets Meta spend the full weekly budget and gather "
    "enough lead signal first. Revisit COST_CAP once the lead-submission conversion event "
    "is confirmed (docs/PRD.md section 2 blocker)."
)


def _lead_floor_note(input: CampaignBriefInput) -> str:
    if input.min_weekly_leads is None:
        return ""
    return (
        f" A floor of {input.min_weekly_leads} lead(s) per week is requested, so the split "
        "keeps every ad set above the platform minimum instead of starving the budget down "
        "to the cheapest single ad set."
    )


def _audience(input: CampaignBriefInput, extra: str) -> AudienceTargeting:
    return AudienceTargeting(
        age_min=18,
        age_max=65,
        genders=[],
        interests=[],
        placements=[],
        geo=input.geo,
        reasoning=extra,
    )


def _proposals(input: CampaignBriefInput) -> list[Proposal]:
    geo = input.geo
    radius = f"{geo.radius} {geo.distance_unit}(s) around {geo.center_label!r}"

    broad = Proposal(
        name="broad-local",
        audience=_audience(
            input,
            "Broad local reach: parents in the service area with no interest narrowing, so "
            f"Meta's delivery can find the cheapest lead within {radius}.",
        ),
        weight=WEIGHT_BROAD,
        reasoning=(
            "Largest share: broad targeting gives the algorithm the most room to learn which "
            "placements and creatives produce enrollment inquiries."
        ),
    )

    interests = Proposal(
        name="interest-parents",
        audience=AudienceTargeting(
            age_min=25,
            age_max=45,
            genders=[],
            interests=["parents with young children", "daycare", "preschool"],
            placements=[],
            geo=geo,
            reasoning=(
                "Interest and age narrowing toward parents of young children; kept inside the "
                f"same {radius} radius so the commute is realistic."
            ),
        ),
        weight=WEIGHT_INTERESTS,
        reasoning=(
            "Second share: a narrower audience tests whether interest targeting beats broad "
            "delivery on cost per tour request."
        ),
    )

    retargeting = Proposal(
        name="retargeting-placeholder",
        audience=AudienceTargeting(
            age_min=18,
            age_max=65,
            genders=[],
            interests=[],
            placements=[],
            geo=geo,
            reasoning=(
                "Placeholder retargeting audience for site visitors and form starters, still "
                f"scoped to {radius}; the underlying custom audience does not exist yet, so "
                "this ad set cannot be launched as-is."
            ),
        ),
        weight=WEIGHT_RETARGETING,
        reasoning=(
            "Smallest share: reserved for warm traffic once a pixel or server-side event is "
            "recording enrollment inquiries. Until then it is a placeholder, not a live ad set."
        ),
    )
    return [broad, interests, retargeting]


def plan(input: CampaignBriefInput) -> CampaignBrief:
    """Build a deterministic brief for ``input``."""
    warnings: list[str] = []

    objective_value = GOAL_TO_OBJECTIVE[input.goal]
    floor_note = _lead_floor_note(input)
    objective = Objective(
        value=objective_value,  # type: ignore[arg-type]
        reasoning=(
            "The goal is cost per qualified lead (tour request / enrollment inquiry), so the "
            "campaign objective is lead generation. OUTCOME_LEADS is a current Meta objective "
            "value; the legacy CONVERSIONS value is being replaced"
            " (https://developers.facebook.com/docs/marketing-api/reference/ad-campaign-group/)."
            + floor_note
        ),
    )

    bidding = BiddingStrategy(
        value="LOWEST_COST_WITHOUT_CAP",
        bid_amount=None,
        reasoning=(
            _NO_CONVERSION_HISTORY
            + " Meta defaults to LOWEST_COST_WITH_BID_CAP when a campaign is created through "
            "the API without a strategy, so the brief states LOWEST_COST_WITHOUT_CAP "
            "explicitly rather than relying on that default."
        ),
    )

    proposals = _proposals(input)
    split_reasoning = (
        f"Weekly budget {input.weekly_budget} is the confirmed cap (docs/PRD.md section 2) and "
        "is the source of truth; the daily figure is derived only for platforms that require "
        "one. Shares are weighted toward broad delivery first." + floor_note
    )
    budget_split = allocate(input.weekly_budget, proposals, reasoning=split_reasoning)

    kept = {ad_set.name for ad_set in budget_split.ad_sets}
    if "retargeting-placeholder" in kept:
        warnings.append(PLACEHOLDER_WARNING)
    dropped = drop_warning(len(proposals), len(budget_split.ad_sets))
    if dropped:
        warnings.append(dropped)
    if len(budget_split.ad_sets) == 1:
        warnings.append(
            "Only one ad set could be funded; splitting into more would push at least one "
            "below the platform minimum weekly budget."
        )

    return CampaignBrief(
        input=input,
        objective=objective,
        budget_split=budget_split,
        bidding=bidding,
        generated_by="rules",
        warnings=warnings,
    )
