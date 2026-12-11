"""Run the optimizer: rules -> GuardedExecutor -> adapter. Guardrails are the only write path."""

from __future__ import annotations

from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal
from typing import Protocol

from ..adapters.models import Campaign
from ..guardrails import (
    AuditLog,
    CapExceeded,
    GuardedExecutor,
    GuardrailConfig,
    KillSwitchActive,
    ProposedChange,
)
from .config import OptimizerConfig
from .rules import evaluate


class CampaignAdapter(Protocol):
    def get_campaigns(self, status: str | None = None) -> list[Campaign]: ...

    def update_budget(self, campaign_id: str, daily_budget: int) -> Campaign: ...


@dataclass
class RunResult:
    proposed: list[ProposedChange] = field(default_factory=list)
    applied_ids: list[str] = field(default_factory=list)
    skipped: dict[str, str] = field(default_factory=dict)
    audit_entries: list[dict[str, str]] = field(default_factory=list)
    halted: bool = False
    errors: dict[str, str] = field(default_factory=dict)


def dollars_to_cents(value: Decimal) -> int:
    return int((value * 100).quantize(Decimal(1), ROUND_HALF_UP))


def run_optimization(
    adapter: CampaignAdapter,
    config: OptimizerConfig,
    guardrails: GuardrailConfig,
    audit_log: AuditLog | None = None,
) -> RunResult:
    audit_log = audit_log or AuditLog(guardrails.audit_log_path)
    proposed, skipped = evaluate(adapter.get_campaigns(), config)
    result = RunResult(proposed=proposed, skipped=skipped)
    if not proposed:
        return result

    def applier(change: ProposedChange) -> None:
        adapter.update_budget(change.campaign_id, dollars_to_cents(change.new_value))

    executor = GuardedExecutor(guardrails, audit_log, applier)
    decreases = [c for c in proposed if c.new_value < c.old_value]
    increases = [c for c in proposed if c.new_value >= c.old_value]
    ordered = decreases + increases
    released = Decimal(0)
    committed = Decimal(0)

    def attempt(ch: ProposedChange) -> bool:
        """Apply one change. True on success; raises KillSwitchActive to halt."""
        try:
            executor.apply(ch)
        except CapExceeded:
            return False
        except KillSwitchActive:
            raise
        except Exception as exc:  # executor already logged FAIL "applier error"
            result.errors[ch.change_id] = repr(exc)
            return False
        return True

    attempted = 0
    try:
        for ch in decreases:
            attempted += 1
            if attempt(ch):
                released += ch.old_value - ch.new_value
        for ch in increases:
            attempted += 1
            delta = ch.new_value - ch.old_value
            if committed + delta > released:
                result.skipped[ch.campaign_id] = (
                    "increase not applied: funding decrease(s) failed guardrails; "
                    "would raise total daily budget"
                )
                continue
            if attempt(ch):
                committed += delta
    except KillSwitchActive:
        result.halted = True
        try:
            executor.apply_batch(ordered[attempted:])
        except KillSwitchActive:
            pass

    ids = {p.change_id for p in proposed}
    result.audit_entries = [e for e in audit_log.entries() if e["change_id"] in ids]
    # Applied only if the guardrails recorded PASS.
    result.applied_ids = [e["change_id"] for e in result.audit_entries if e["result"] == "PASS"]
    return result
