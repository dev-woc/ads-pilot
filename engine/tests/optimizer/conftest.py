from decimal import Decimal
from importlib import resources

import pytest

from ads_pilot_engine.adapters.mock_meta import MockMetaAdapter
from ads_pilot_engine.guardrails import AuditLog, GuardrailConfig
from ads_pilot_engine.optimizer import OptimizerConfig, load_optimizer_config


@pytest.fixture(autouse=True)
def _clear_env(monkeypatch):
    monkeypatch.delenv("ADS_PILOT_KILL_SWITCH", raising=False)


@pytest.fixture
def bundled_config() -> OptimizerConfig:
    path = resources.files("ads_pilot_engine.optimizer").joinpath(
        "fixtures", "optimizer_targets.json"
    )
    return load_optimizer_config(str(path))


@pytest.fixture
def adapter() -> MockMetaAdapter:
    return MockMetaAdapter()


@pytest.fixture
def audit_path(tmp_path):
    return tmp_path / "audit.jsonl"


@pytest.fixture
def audit(audit_path) -> AuditLog:
    return AuditLog(audit_path)


@pytest.fixture
def roomy_guardrails(audit_path) -> GuardrailConfig:
    return GuardrailConfig(
        daily_cap=Decimal("100"), total_cap=Decimal("100000"), audit_log_path=audit_path
    )
