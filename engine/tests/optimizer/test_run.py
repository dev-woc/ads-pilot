from decimal import Decimal

from ads_pilot_engine.guardrails import GuardrailConfig
from ads_pilot_engine.guardrails.audit import RESULTS
from ads_pilot_engine.optimizer import RULE_NAMES, run_optimization


def budgets(adapter):
    return {c.id: c.daily_budget for c in adapter.get_campaigns()}


def test_e2e_bundled_fixture_passes(adapter, bundled_config, roomy_guardrails, audit):
    before = budgets(adapter)
    res = run_optimization(adapter, bundled_config, roomy_guardrails, audit)
    entries = audit.entries()
    assert len(entries) >= 2 and entries == res.audit_entries
    for e in entries:
        assert e["result"] in RESULTS
        assert e["rule"] in RULE_NAMES
        assert e["account_id"] == "act_1000000001"
    assert {e["result"] for e in entries} == {"PASS"}
    after = budgets(adapter)
    assert sum(after.values()) <= sum(before.values())
    assert after["120330000000003"] == 0  # over CPA pause threshold
    assert after["120330000000002"] > before["120330000000002"]
    assert after["120330000000001"] > before["120330000000001"]
    assert set(res.skipped) == {"120330000000004", "120330000000005", "120330000000006"}


def test_e2e_mock_default_has_fail(adapter, bundled_config, tmp_path):
    guard = GuardrailConfig.mock_default(tmp_path / "a.jsonl")
    res = run_optimization(adapter, bundled_config, guard)
    fails = [e for e in res.audit_entries if e["result"] == "FAIL"]
    assert any(e["campaign_id"] == "120330000000001" for e in fails)
    assert any(e["result"] == "PASS" for e in res.audit_entries)


def test_adapter_budgets_match_pass_entries_only(adapter, bundled_config, tmp_path):
    guard = GuardrailConfig.mock_default(tmp_path / "a.jsonl")
    before = budgets(adapter)
    res = run_optimization(adapter, bundled_config, guard)
    after = budgets(adapter)
    passed = {e["campaign_id"]: e for e in res.audit_entries if e["result"] == "PASS"}
    for cid, cents in after.items():
        if cid in passed:
            assert Decimal(passed[cid]["new_value"]) * 100 == cents
        else:
            assert cents == before[cid]
    assert len(res.applied_ids) == len(passed)


def test_proposals_in_dollars(adapter, bundled_config, roomy_guardrails):
    res = run_optimization(adapter, bundled_config, roomy_guardrails)
    old = {c.id: c.daily_budget for c in adapter.get_campaigns()}
    # adapter has been updated; compare proposals against the fixture originals
    originals = {
        "120330000000001": 5000,
        "120330000000002": 3000,
        "120330000000003": 4000,
    }
    assert old  # sanity
    for p in res.proposed:
        assert p.old_value == Decimal(originals[p.campaign_id]) / 100


def test_daily_cap_fail_leaves_budget(adapter, bundled_config, tmp_path):
    guard = GuardrailConfig(
        daily_cap=Decimal("40"), total_cap=Decimal("100000"), audit_log_path=tmp_path / "a.jsonl"
    )
    before = budgets(adapter)
    res = run_optimization(adapter, bundled_config, guard)
    failed = [e for e in res.audit_entries if e["result"] == "FAIL"]
    assert failed
    after = budgets(adapter)
    for e in failed:
        assert after[e["campaign_id"]] == before[e["campaign_id"]]
        assert "daily_cap" in e["reason"]


def test_kill_switch_flag(adapter, bundled_config, roomy_guardrails):
    guard = roomy_guardrails.model_copy(update={"kill_switch": True})
    before = budgets(adapter)
    res = run_optimization(adapter, bundled_config, guard)
    assert res.halted and res.applied_ids == []
    assert budgets(adapter) == before
    assert res.audit_entries
    assert {e["result"] for e in res.audit_entries} == {"BLOCKED_KILL_SWITCH"}


def test_kill_switch_env(adapter, bundled_config, roomy_guardrails, monkeypatch):
    monkeypatch.setenv("ADS_PILOT_KILL_SWITCH", "1")
    before = budgets(adapter)
    res = run_optimization(adapter, bundled_config, roomy_guardrails)
    assert res.halted and budgets(adapter) == before
    assert {e["result"] for e in res.audit_entries} == {"BLOCKED_KILL_SWITCH"}


def test_noop_run_writes_nothing(adapter, roomy_guardrails, audit_path):
    from opt_helpers import make_config

    res = run_optimization(adapter, make_config({}), roomy_guardrails)
    assert res.proposed == [] and not res.halted and not audit_path.exists()
