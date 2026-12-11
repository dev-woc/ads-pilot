"""Exact weekly budget allocation across proposed ad sets.

All arithmetic happens in **integer cents** using :class:`fractions.Fraction`, so no float
ever touches money. A largest-remainder split guarantees the ad-set budgets sum to the cap
exactly; nothing can exceed it.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from decimal import ROUND_DOWN, Decimal
from fractions import Fraction

from .errors import SplitError
from .models import AdSet, AudienceTargeting, BudgetSplit

__all__ = ["MIN_AD_SET_WEEKLY", "Proposal", "allocate"]

# ASSUMPTION: Meta's documented minimum daily budget per ad set for USD was not verified for
# this issue, so $1.00/day ($7.00/week) is a conservative stand-in. Revisit against the
# Marketing API docs before trusting it as a platform limit.
MIN_AD_SET_WEEKLY = Decimal("7.00")

_HUNDRED = Decimal(100)


@dataclass(frozen=True)
class Proposal:
    """A candidate ad set before its budget share is known."""

    name: str
    audience: AudienceTargeting
    weight: Decimal
    reasoning: str


def _to_cents(amount: Decimal) -> int:
    """Exact cents; ``amount`` is already quantized to 0.01 so this never rounds."""
    return int((amount * _HUNDRED).to_integral_value(rounding=ROUND_DOWN))


def _largest_remainder(cap_cents: int, weights: Sequence[Fraction]) -> list[int]:
    """Split ``cap_cents`` by ``weights``; the result sums to ``cap_cents`` exactly."""
    total = sum(weights, Fraction(0))
    raw = [Fraction(cap_cents) * w / total for w in weights]
    floors = [r.numerator // r.denominator for r in raw]
    leftover = cap_cents - sum(floors)
    order = sorted(
        range(len(raw)),
        key=lambda i: (raw[i] - floors[i], weights[i], -i),
        reverse=True,
    )
    for i in order[:leftover]:
        floors[i] += 1
    return floors


def _fundable_count(cap_cents: int, weights: Sequence[Fraction]) -> int | None:
    """Largest prefix size (dropping lowest weights first) every member of which is fundable."""
    minimum = _to_cents(MIN_AD_SET_WEEKLY)
    order = sorted(range(len(weights)), key=lambda i: (weights[i], -i), reverse=True)
    for keep in range(len(order), 0, -1):
        chosen = sorted(order[:keep])
        shares = _largest_remainder(cap_cents, [weights[i] for i in chosen])
        if all(share >= minimum for share in shares):
            return keep
    return None


def allocate(
    weekly_budget: Decimal,
    proposals: Sequence[Proposal],
    reasoning: str = "",
) -> BudgetSplit:
    """Split ``weekly_budget`` across ``proposals`` without exceeding it.

    Raises :class:`SplitError` when not even one ad set can be funded at
    :data:`MIN_AD_SET_WEEKLY`; an empty or zero split is never returned.
    """
    if not proposals:
        raise SplitError("no ad set proposals were supplied; nothing to fund")

    weights: list[Fraction] = []
    for proposal in proposals:
        if proposal.weight <= 0:
            raise SplitError(
                f"ad set {proposal.name!r} has a non-positive weight {proposal.weight}"
            )
        weights.append(Fraction(proposal.weight))

    cap_cents = _to_cents(weekly_budget)
    minimum = _to_cents(MIN_AD_SET_WEEKLY)
    if cap_cents < minimum:
        raise SplitError(
            f"weekly budget {weekly_budget} is below the {MIN_AD_SET_WEEKLY} minimum for a "
            "single ad set"
        )

    keep = _fundable_count(cap_cents, weights)
    if keep is None or keep < 1:
        raise SplitError(f"weekly budget {weekly_budget} cannot fund any ad set")

    chosen = sorted(
        sorted(range(len(proposals)), key=lambda i: (weights[i], -i), reverse=True)[:keep]
    )
    shares = _largest_remainder(cap_cents, [weights[i] for i in chosen])

    ad_sets = [
        AdSet(
            name=proposal.name,
            audience=proposal.audience,
            weekly_budget=(Decimal(share) / 100),
            reasoning=proposal.reasoning,
        )
        for proposal, share in ((proposals[i], s) for i, s in zip(chosen, shares, strict=True))
    ]
    if not ad_sets:  # pragma: no cover - defensive; keep is always >= 1 here
        raise SplitError(f"weekly budget {weekly_budget} produced an empty split")

    dropped = len(proposals) - len(ad_sets)
    if not reasoning:
        reasoning = (
            f"Split {weekly_budget} across {len(ad_sets)} ad set(s) by relative weight, "
            "rounded to whole cents so the total matches the weekly cap exactly."
        )
    if dropped:
        reasoning += (
            f" {dropped} lower-weight ad set(s) were dropped: they could not reach the "
            f"{MIN_AD_SET_WEEKLY} weekly minimum."
        )
    return BudgetSplit(weekly_cap=weekly_budget, ad_sets=ad_sets, reasoning=reasoning)
