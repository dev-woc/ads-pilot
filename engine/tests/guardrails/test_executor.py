import ast
from decimal import Decimal
from pathlib import Path

import pytest
from conftest import make_change

import ads_pilot_engine.guardrails as pkg
from ads_pilot_engine.guardrails import CapExceeded, GuardedExecutor, KillSwitchActive


def test_cap_breach(executor, applier, audit):
    change = make_change(new="80", old="20")
    with pytest.raises(CapExceeded):
        executor.apply(change)
    assert applier.calls == []
    (entry,) = audit.entries()
    assert entry["result"] == "FAIL"
    assert all(entry[k] for k in ("timestamp", "account_id", "campaign_id", "field", "rule"))
    assert entry["old_value"] == "20"
    assert entry["new_value"] == "80"


def test_total_cap_breach(executor, applier, audit):
    with pytest.raises(CapExceeded):
        executor.apply(make_change(new="20", spend="990"))
    assert applier.calls == []
    assert [e["result"] for e in audit.entries()] == ["FAIL"]


def test_boundary_passes_without_clamping(executor, applier, audit):
    executor.apply(make_change(new="50"))
    assert applier.calls[0].new_value == Decimal("50")
    (entry,) = audit.entries()
    assert entry["result"] == "PASS"
    assert entry["new_value"] == "50"


def test_applier_error_logged_fail(config, audit):
    def boom(change):
        raise RuntimeError("nope")

    ex = GuardedExecutor(config, audit, boom)
    with pytest.raises(RuntimeError):
        ex.apply(make_change())
    (entry,) = audit.entries()
    assert entry["result"] == "FAIL"
    assert "nope" in entry["reason"]


def test_audit_coverage_mixed_run(executor, applier, audit, monkeypatch):
    changes = [make_change(new="10"), make_change(new="99"), make_change(new="30")]
    executor.apply_batch(changes)
    executor.apply(make_change(new="40"))
    with pytest.raises(CapExceeded):
        executor.apply(make_change(new="70"))
    monkeypatch.setenv("ADS_PILOT_KILL_SWITCH", "1")
    with pytest.raises(KillSwitchActive):
        executor.apply(make_change(new="5"))

    entries = audit.entries()
    attempts = 3 + 1 + 1 + 1
    assert len(entries) == attempts
    applied_ids = [c.change_id for c in applier.calls]
    assert len(applied_ids) == 3
    pass_ids = [e["change_id"] for e in entries if e["result"] == "PASS"]
    assert sorted(pass_ids) == sorted(applied_ids)


def test_public_apply_methods_are_guarded():
    src = Path(pkg.__file__).parent / "executor.py"
    tree = ast.parse(src.read_text())
    cls = next(n for n in tree.body if isinstance(n, ast.ClassDef) and n.name == "GuardedExecutor")
    for fn in cls.body:
        if isinstance(fn, ast.FunctionDef) and fn.name in ("apply", "apply_batch", "retry"):
            names = [d.id for d in fn.decorator_list if isinstance(d, ast.Name)]
            assert "guarded_execution_path" in names, fn.name


FORBIDDEN = ("requests", "httpx", "urllib.request", "socket", "google.ads", "facebook_business")


def test_no_live_access_imports():
    for path in Path(pkg.__file__).parent.glob("*.py"):
        for node in ast.walk(ast.parse(path.read_text())):
            mods = []
            if isinstance(node, ast.Import):
                mods = [a.name for a in node.names]
            elif isinstance(node, ast.ImportFrom) and node.module and node.level == 0:
                mods = [node.module] + [f"{node.module}.{a.name}" for a in node.names]
            for m in mods:
                for bad in FORBIDDEN:
                    assert m != bad and not m.startswith(bad + "."), f"{path.name} imports {m}"
