"""WAY-91 rework: funded increases, applier errors, sub-cent shares."""

from decimal import Decimal

from opt_helpers import make_campaign, make_config

from ads_pilot_engine.guardrails import GuardrailConfig
from ads_pilot_engine.optimizer import evaluate, run_optimization


class StubAdapter:
    def __init__(self, campaigns, fail_on=()):
        self.campaigns = {c.id: c for c in campaigns}
        self.fail_on = set(fail_on)

    def get_campaigns(self, status=None):
        return list(self.campaigns.values())

    def update_budget(self, campaign_id, daily_budget):
        if campaign_id in self.fail_on:
            raise RuntimeError("boom")
        c = self.campaigns[campaign_id].model_copy(update={"daily_budget": daily_budget})
        self.campaigns[campaign_id] = c
        return c

    def total(self):
        return sum(c.daily_budget for c in self.campaigns.values())


def roomy(tmp_path, total_cap="1000"):
    return GuardrailConfig(
        daily_cap=Decimal("100"),
        total_cap=Decimal(total_cap),
        audit_log_path=tmp_path / "a.jsonl",
    )


def test_applier_error_returns_result(tmp_path):
    adapter = StubAdapter(
        [
            make_campaign("1", budget=4000, cpa="100"),
            make_campaign("2", budget=2000, cpa="12"),
            make_campaign("3", budget=1000, roas="5"),
        ],
        fail_on={"1"},
    )
    cfg = make_config({"1": ("1", "10"), "2": ("1", "10"), "3": ("1", "10")})
    res = run_optimization(adapter, cfg, roomy(tmp_path))
    bad = next(p for p in res.proposed if p.campaign_id == "1")
    assert bad.change_id in res.errors
    entry = next(e for e in res.audit_entries if e["change_id"] == bad.change_id)
    assert entry["result"] == "FAIL" and "applier error" in entry["reason"]
    later = [e for e in res.audit_entries if e["campaign_id"] != "1"]
    assert any(e["result"] == "PASS" for e in later)


def test_failed_decrease_blocks_increase(tmp_path):
    adapter = StubAdapter(
        [
            make_campaign("1", budget=4000, cpa="100", spend="2000"),
            make_campaign("2", budget=1000, roas="5", spend="0"),
        ]
    )
    cfg = make_config({"1": ("1", "10"), "2": ("1", "10")})
    before = adapter.total()
    res = run_optimization(adapter, cfg, roomy(tmp_path))
    assert any(e["campaign_id"] == "1" and e["result"] == "FAIL" for e in res.audit_entries)
    assert not any(e["campaign_id"] == "2" for e in res.audit_entries)
    assert "funding decrease" in res.skipped["2"]
    assert adapter.total() <= before


def test_sub_cent_share_is_skipped():
    campaigns = [
        make_campaign("1", budget=200, cpa="12"),
        make_campaign("2", budget=1000, roas="1"),
        make_campaign("3", budget=1000, roas="1000"),
    ]
    cfg = make_config(
        {"1": ("1", "10"), "2": ("1", "10"), "3": ("1", "10")},
        throttle_factor=Decimal("0.99"),
        min_budget_cents=0,
    )
    proposed, skipped = evaluate(campaigns, cfg)
    assert "below $0.01" in skipped["2"]
    assert not any(p.campaign_id == "2" for p in proposed)


def test_bundled_fixture_total_budget_never_rises(adapter, bundled_config, tmp_path):
    guard = GuardrailConfig.mock_default(tmp_path / "a.jsonl")
    before = sum(c.daily_budget for c in adapter.get_campaigns())
    run_optimization(adapter, bundled_config, guard)
    assert sum(c.daily_budget for c in adapter.get_campaigns()) <= before
