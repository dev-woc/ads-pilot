"""Pure spend-cap checks. Values are never clamped or altered."""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field

from .config import GuardrailConfig


class ProposedChange(BaseModel):
    change_id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    account_id: str
    campaign_id: str
    field: Literal["daily_budget", "bid"]
    old_value: Decimal
    new_value: Decimal
    rule: str
    spend_to_date: Decimal


class CheckResult(BaseModel):
    passed: bool
    reason: str


def check_caps(change: ProposedChange, config: GuardrailConfig) -> CheckResult:
    """Pass/fail only; the change's ``new_value`` is never modified."""
    new = change.new_value
    if new < 0:
        return CheckResult(passed=False, reason=f"negative value {new}")
    if change.spend_to_date < 0:
        return CheckResult(passed=False, reason=f"negative spend_to_date {change.spend_to_date}")
    if change.field == "daily_budget":
        if new > config.daily_cap:
            return CheckResult(passed=False, reason=f"exceeds daily_cap {config.daily_cap}")
        projected = change.spend_to_date + new
        if projected > config.total_cap:
            return CheckResult(
                passed=False,
                reason=f"spend_to_date + new budget {projected} exceeds total_cap "
                f"{config.total_cap}",
            )
    return CheckResult(passed=True, reason="within caps")
