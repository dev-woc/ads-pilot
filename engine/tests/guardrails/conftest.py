from decimal import Decimal

import pytest

from ads_pilot_engine.guardrails import (
    AuditLog,
    GuardedExecutor,
    GuardrailConfig,
    ProposedChange,
)


class FakeApplier:
    def __init__(self) -> None:
        self.calls: list[ProposedChange] = []

    def __call__(self, change: ProposedChange) -> None:
        self.calls.append(change)


def make_change(new="20", old="10", spend="0", field="daily_budget", rule="X") -> ProposedChange:
    return ProposedChange(
        account_id="acct",
        campaign_id="camp",
        field=field,
        old_value=Decimal(old),
        new_value=Decimal(new),
        rule=rule,
        spend_to_date=Decimal(spend),
    )


@pytest.fixture(autouse=True)
def _clear_env(monkeypatch):
    monkeypatch.delenv("ADS_PILOT_KILL_SWITCH", raising=False)


@pytest.fixture
def config(tmp_path) -> GuardrailConfig:
    return GuardrailConfig.mock_default(tmp_path / "audit.jsonl")


@pytest.fixture
def audit(config) -> AuditLog:
    return AuditLog(config.audit_log_path)


@pytest.fixture
def applier() -> FakeApplier:
    return FakeApplier()


@pytest.fixture
def executor(config, audit, applier) -> GuardedExecutor:
    return GuardedExecutor(config, audit, applier)
