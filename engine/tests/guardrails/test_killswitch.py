import pytest
from conftest import FakeApplier, make_change

from ads_pilot_engine.guardrails import (
    GuardedExecutor,
    KillSwitchActive,
    assert_not_killed,
    config_from_args,
    is_active,
)


def test_inactive_by_default(config):
    assert not is_active(config)
    assert_not_killed(config)


@pytest.mark.parametrize("val,expected", [("1", True), ("true", True), ("0", False), ("", False)])
def test_env_var(config, monkeypatch, val, expected):
    monkeypatch.setenv("ADS_PILOT_KILL_SWITCH", val)
    assert is_active(config) is expected


def test_env_reread_every_call(config, monkeypatch):
    assert not is_active(config)
    monkeypatch.setenv("ADS_PILOT_KILL_SWITCH", "1")
    assert is_active(config)
    monkeypatch.delenv("ADS_PILOT_KILL_SWITCH")
    assert not is_active(config)


def test_cli_flag(tmp_path):
    assert config_from_args(["--audit-log", str(tmp_path / "a")]).kill_switch is False
    assert config_from_args(["--kill-switch", "--audit-log", str(tmp_path / "a")]).kill_switch


def _invoke(ex, path):
    if path == "apply":
        ex.apply(make_change())
    elif path == "apply_batch":
        ex.apply_batch([make_change(), make_change()])
    else:
        ex.retry(make_change())


@pytest.mark.parametrize("source", ["config", "env"])
@pytest.mark.parametrize("path", ["apply", "apply_batch", "retry"])
def test_every_path_blocked(config, audit, applier, monkeypatch, source, path):
    if source == "config":
        cfg = config.model_copy(update={"kill_switch": True})
    else:
        cfg = config
        monkeypatch.setenv("ADS_PILOT_KILL_SWITCH", "1")
    ex = GuardedExecutor(cfg, audit, applier)
    with pytest.raises(KillSwitchActive):
        _invoke(ex, path)
    assert applier.calls == []
    entries = audit.entries()
    assert entries
    assert all(e["result"] == "BLOCKED_KILL_SWITCH" for e in entries)


def test_flipped_mid_batch(config, audit, monkeypatch):
    calls = []

    def applier(change):
        calls.append(change)
        monkeypatch.setenv("ADS_PILOT_KILL_SWITCH", "1")

    ex = GuardedExecutor(config, audit, applier)
    batch = [make_change(new="10"), make_change(new="11"), make_change(new="12")]
    with pytest.raises(KillSwitchActive):
        ex.apply_batch(batch)
    assert calls == [batch[0]]
    results = [e["result"] for e in audit.entries()]
    assert results == ["PASS", "BLOCKED_KILL_SWITCH", "BLOCKED_KILL_SWITCH"]


def test_flipped_between_check_and_apply(config, audit, applier, monkeypatch):
    import ads_pilot_engine.guardrails.executor as mod

    real = mod.check_caps

    def flipping(change, cfg):
        res = real(change, cfg)
        monkeypatch.setenv("ADS_PILOT_KILL_SWITCH", "1")
        return res

    monkeypatch.setattr(mod, "check_caps", flipping)
    ex = GuardedExecutor(config, audit, applier)
    with pytest.raises(KillSwitchActive):
        ex.apply(make_change())
    assert applier.calls == []
    assert [e["result"] for e in audit.entries()] == ["BLOCKED_KILL_SWITCH"]


def test_retry_by_id_after_unblock(config, audit, monkeypatch):
    applier = FakeApplier()
    ex = GuardedExecutor(config, audit, applier)
    change = make_change()
    monkeypatch.setenv("ADS_PILOT_KILL_SWITCH", "1")
    with pytest.raises(KillSwitchActive):
        ex.apply(change)
    monkeypatch.delenv("ADS_PILOT_KILL_SWITCH")
    ex.retry(change.change_id)
    assert applier.calls == [change]
