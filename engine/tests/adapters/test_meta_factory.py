from datetime import date
from decimal import Decimal

import pytest

from ads_pilot_engine.adapters import (
    MetaConfigError,
    MetaLiveAdapter,
    MetaLiveConfig,
    MockMetaAdapter,
    build_adapter,
)
from ads_pilot_engine.guardrails import GuardrailConfig


@pytest.fixture(autouse=True)
def _no_network(monkeypatch):
    def boom(*a, **k):
        raise AssertionError("network access attempted")

    monkeypatch.setattr("urllib.request.urlopen", boom)


@pytest.fixture
def guard(tmp_path):
    return GuardrailConfig(
        daily_cap=Decimal("50"), total_cap=Decimal("1000"), audit_log_path=tmp_path / "a.jsonl"
    )


def enabled(**kw) -> MetaLiveConfig:
    base = dict(
        enabled=True,
        ad_account_id="act_42",
        confirmed_daily_cap=Decimal("50"),
        confirmed_total_cap=Decimal("1000"),
        caps_confirmed_by="tester",
        caps_confirmed_at=date(2026, 1, 1),
    )
    base.update(kw)
    return MetaLiveConfig(**base)


def test_flag_off_returns_mock(guard):
    assert isinstance(build_adapter(MetaLiveConfig(), guard, {}), MockMetaAdapter)
    assert isinstance(
        build_adapter(MetaLiveConfig(enabled=False, ad_account_id="act_1"), guard, {}),
        MockMetaAdapter,
    )


def test_caps_mismatch_raises(guard):
    with pytest.raises(MetaConfigError, match="caps not confirmed"):
        build_adapter(enabled(confirmed_daily_cap=Decimal("51")), guard, {"META_ACCESS_TOKEN": "t"})
    with pytest.raises(MetaConfigError, match="caps not confirmed"):
        build_adapter(
            enabled(confirmed_total_cap=Decimal("999")), guard, {"META_ACCESS_TOKEN": "t"}
        )


@pytest.mark.parametrize("env", [{}, {"META_ACCESS_TOKEN": ""}])
def test_missing_token_raises(guard, env):
    with pytest.raises(MetaConfigError, match="META_ACCESS_TOKEN"):
        build_adapter(enabled(), guard, env)


def test_enabled_builds_live_adapter(guard):
    adapter = build_adapter(enabled(), guard, {"META_ACCESS_TOKEN": "secret-xyz"})
    assert isinstance(adapter, MetaLiveAdapter)
    assert "secret-xyz" not in repr(adapter)
