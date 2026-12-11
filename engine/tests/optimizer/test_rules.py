from decimal import Decimal

from opt_helpers import make_campaign, make_config

from ads_pilot_engine.optimizer import evaluate, propose_changes


def by_id(changes):
    return {c.campaign_id: c for c in changes}


def test_shift_direction_and_budget_neutral():
    camps = [
        make_campaign("1", budget=5000, roas="5", cpa="10"),  # winner
        make_campaign("2", budget=4000, roas="1", cpa="10"),  # below target
    ]
    cfg = make_config({"1": ("3", "20"), "2": ("3", "20")})
    ch = by_id(propose_changes(camps, cfg))
    assert ch["2"].new_value == Decimal("36.00") and ch["2"].old_value == Decimal("40")
    assert ch["1"].new_value == Decimal("54.00")
    assert all(c.rule == "ROAS_SHIFT" for c in ch.values())


def test_decreases_before_increases_and_total_not_up():
    camps = [
        make_campaign("1", budget=3000, roas="5", cpa="10"),
        make_campaign("2", budget=4000, roas="1", cpa="40"),
        make_campaign("3", budget=2000, roas="9", cpa="10"),
    ]
    cfg = make_config({k: ("3", "20") for k in "123"})
    changes = propose_changes(camps, cfg)
    kinds = [c.new_value < c.old_value for c in changes]
    assert kinds == sorted(kinds, reverse=True)
    assert sum(c.new_value for c in changes) <= sum(c.old_value for c in changes)


def test_throttle_vs_pause_thresholds():
    camps = [
        make_campaign("1", budget=4000, cpa="25"),  # >20, <=30 -> throttle
        make_campaign("2", budget=4000, cpa="30"),  # == 1.5x -> throttle
        make_campaign("3", budget=4000, cpa="30.01"),  # pause
        make_campaign("4", budget=4000, cpa="20"),  # at ceiling -> no breach
    ]
    cfg = make_config({k: ("3", "20") for k in "1234"})
    ch = by_id(propose_changes(camps, cfg))
    assert ch["1"].rule == "CPA_CEILING_THROTTLE" and ch["1"].new_value == Decimal("20.00")
    assert ch["2"].rule == "CPA_CEILING_THROTTLE"
    assert ch["3"].rule == "CPA_CEILING_PAUSE" and ch["3"].new_value == Decimal(0)
    assert ch["4"].rule == "ROAS_SHIFT" and ch["4"].new_value > ch["4"].old_value


def test_per_campaign_targets_change_outcome():
    camps = [
        make_campaign("1", budget=4000, roas="1", cpa="25"),
        make_campaign("2", budget=4000, roas="1", cpa="25"),
    ]
    cfg = make_config({"1": ("3", "20"), "2": ("3", "40")})
    ch = by_id(propose_changes(camps, cfg))
    assert ch["1"].rule == "CPA_CEILING_THROTTLE"
    assert "2" not in ch  # no breach, below target, no recipients -> unchanged


def test_skips_null_metrics_non_active_and_missing_targets():
    camps = [
        make_campaign("1", roas=None, cpa=None),
        make_campaign("2", status="PAUSED", cpa="99"),
        make_campaign("3", cpa="99"),
        make_campaign("4", cpa="99"),
    ]
    cfg = make_config({"1": ("3", "20"), "2": ("3", "20"), "4": ("3", "20")})
    changes, skipped = evaluate(camps, cfg)
    assert set(skipped) == {"1", "2", "3"}
    assert "no targets" in skipped["3"]
    assert [c.campaign_id for c in changes] == ["4"]


def test_values_are_decimal_dollars():
    camps = [make_campaign("1", budget=5025, cpa="99")]
    (c,) = propose_changes(camps, make_config({"1": ("3", "20")}))
    assert c.old_value == Decimal(5025) / 100
    assert isinstance(c.new_value, Decimal) and isinstance(c.old_value, Decimal)
    assert c.account_id == "act_test"
