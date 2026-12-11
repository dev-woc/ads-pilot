"""Pure optimization rules. No I/O; all thresholds come from ``OptimizerConfig.targets``.

Budgets: ``Campaign.daily_budget`` is in cents; proposals are in dollars (cents / 100).
"""

from __future__ import annotations

from collections.abc import Iterable
from decimal import ROUND_DOWN, ROUND_HALF_UP, Decimal

from ..adapters.models import Campaign
from ..guardrails import ProposedChange
from .config import CampaignTargets, OptimizerConfig

RULE_THROTTLE = "CPA_CEILING_THROTTLE"
RULE_PAUSE = "CPA_CEILING_PAUSE"
RULE_SHIFT = "ROAS_SHIFT"
RULE_NAMES = (RULE_THROTTLE, RULE_PAUSE, RULE_SHIFT)

_CENT = Decimal("0.01")


def cents_to_dollars(cents: int) -> Decimal:
    return Decimal(cents) / 100


def _eligible(
    campaigns: Iterable[Campaign], config: OptimizerConfig
) -> tuple[list[tuple[Campaign, CampaignTargets]], dict[str, str]]:
    skipped: dict[str, str] = {}
    out: list[tuple[Campaign, CampaignTargets]] = []
    for c in sorted(campaigns, key=lambda c: c.id):
        if c.status != "ACTIVE":
            skipped[c.id] = f"status {c.status} is not ACTIVE"
        elif c.roas is None or c.cpa is None:
            skipped[c.id] = "missing roas/cpa metrics"
        elif c.id not in config.targets:
            skipped[c.id] = "no targets configured"
        else:
            out.append((c, config.targets[c.id]))
    return out, skipped


def evaluate(
    campaigns: Iterable[Campaign], config: OptimizerConfig
) -> tuple[list[ProposedChange], dict[str, str]]:
    """Return (proposed changes, skip reasons by campaign id)."""
    eligible, skipped = _eligible(campaigns, config)
    floor = cents_to_dollars(config.min_budget_cents)

    def make(c: Campaign, rule: str, new: Decimal) -> ProposedChange:
        return ProposedChange(
            account_id=config.account_id,
            campaign_id=c.id,
            field="daily_budget",
            old_value=cents_to_dollars(c.daily_budget),
            new_value=new,
            rule=rule,
            spend_to_date=c.spend,
        )

    decreases: list[ProposedChange] = []
    recipients: list[Campaign] = []
    below_target: list[Campaign] = []
    freed = Decimal(0)

    for c, t in eligible:
        assert c.cpa is not None and c.roas is not None
        old = cents_to_dollars(c.daily_budget)
        if c.cpa > t.cpa_ceiling:
            if c.cpa > config.pause_cpa_multiple * t.cpa_ceiling:
                new, rule = Decimal(0), RULE_PAUSE
            else:
                throttled = (old * config.throttle_factor).quantize(_CENT, ROUND_HALF_UP)
                new, rule = min(old, max(throttled, floor)), RULE_THROTTLE
            if new < old:
                decreases.append(make(c, rule, new))
                freed += old - new
        elif c.roas >= t.roas_target:
            recipients.append(c)
        else:
            below_target.append(c)

    if freed == 0 and recipients:
        for c in below_target:
            old = cents_to_dollars(c.daily_budget)
            cut = (old * config.shift_fraction).quantize(_CENT, ROUND_DOWN)
            new = max(old - cut, min(old, floor))
            if new < old:
                decreases.append(make(c, RULE_SHIFT, new))
                freed += old - new

    increases: list[ProposedChange] = []
    total_roas = sum((c.roas for c in recipients if c.roas is not None), Decimal(0))
    if freed > 0 and total_roas > 0:
        for c in recipients:
            assert c.roas is not None
            share = (freed * c.roas / total_roas).quantize(_CENT, ROUND_DOWN)
            if share > 0:
                old = cents_to_dollars(c.daily_budget)
                increases.append(make(c, RULE_SHIFT, old + share))
            else:
                skipped[c.id] = "ROAS shift share below $0.01; no change"

    key = lambda ch: ch.campaign_id  # noqa: E731
    return sorted(decreases, key=key) + sorted(increases, key=key), skipped


def propose_changes(campaigns: Iterable[Campaign], config: OptimizerConfig) -> list[ProposedChange]:
    """Decreases first, then increases; proposed increases sum to at most the proposed decreases.

    ``run_optimization`` only applies increases funded by decreases that passed guardrails.
    """
    return evaluate(campaigns, config)[0]
