from decimal import Decimal

import pytest
from conftest import make_change
from pydantic import ValidationError

from ads_pilot_engine.guardrails import GuardrailConfig, check_caps, load_config


def test_mock_defaults(config):
    assert config.daily_cap == Decimal("50")
    assert config.total_cap == Decimal("1000")


def test_caps_are_configurable(tmp_path):
    cfg = GuardrailConfig(daily_cap=Decimal("5"), total_cap=Decimal("9"), audit_log_path=tmp_path)
    assert not check_caps(make_change(new="6"), cfg).passed


def test_caps_must_be_positive(tmp_path):
    with pytest.raises(ValidationError):
        GuardrailConfig(daily_cap=Decimal("0"), total_cap=Decimal("1"), audit_log_path=tmp_path)


def test_daily_cap_breach(config):
    res = check_caps(make_change(new="50.01"), config)
    assert not res.passed
    assert "daily_cap" in res.reason


def test_total_cap_breach(config):
    res = check_caps(make_change(new="20", spend="990"), config)
    assert not res.passed
    assert "total_cap" in res.reason


def test_boundary_passes(config):
    assert check_caps(make_change(new="50"), config).passed
    assert check_caps(make_change(new="20", spend="980"), config).passed


def test_negative_rejected(config):
    assert not check_caps(make_change(new="-1"), config).passed
    assert not check_caps(make_change(new="-1", field="bid"), config).passed


def test_change_not_mutated(config):
    change = make_change(new="500")
    check_caps(change, config)
    assert change.new_value == Decimal("500")


def test_load_config_json_and_toml(tmp_path):
    j = tmp_path / "c.json"
    j.write_text('{"daily_cap": "12.5", "total_cap": 100, "audit_log_path": "a.jsonl"}')
    t = tmp_path / "c.toml"
    t.write_text(
        'daily_cap = "12.5"\ntotal_cap = "100"\nkill_switch = true\naudit_log_path = "a"\n'
    )
    assert load_config(j).daily_cap == Decimal("12.5")
    assert load_config(t).kill_switch is True
    with pytest.raises(ValueError):
        load_config(tmp_path / "c.yaml")
