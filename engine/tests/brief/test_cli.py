"""CLI behaviour: exit 0 on a valid brief, exit 2 with a one-line error and no traceback."""

from __future__ import annotations

import json
import os
import subprocess
import sys
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest

from ads_pilot_engine.brief.__main__ import main

ENGINE_ROOT = Path(__file__).resolve().parents[2]


def _write(tmp_path: Path, payload: Any, name: str = "brief.json") -> Path:
    path = tmp_path / name
    path.write_text(json.dumps(payload), encoding="utf-8")
    return path


def test_daycare_fixture_exits_zero(fixture_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert main(["--input", str(fixture_path)]) == 0


def test_daycare_fixture_emits_valid_json(
    fixture_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    assert main(["--input", str(fixture_path), "--format", "json"]) == 0
    payload = json.loads(capsys.readouterr().out)
    assert payload["objective"]["value"] == "OUTCOME_LEADS"
    assert payload["bidding"]["value"] == "LOWEST_COST_WITHOUT_CAP"
    assert payload["generated_by"] == "rules"


def test_daycare_fixture_json_keeps_money_exact(
    fixture_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    main(["--input", str(fixture_path)])
    payload = json.loads(capsys.readouterr().out)
    assert Decimal(payload["input"]["weekly_budget"]) == Decimal("250.00")
    assert Decimal(payload["budget_split"]["weekly_cap"]) == Decimal("250.00")
    total = sum(Decimal(ad_set["weekly_budget"]) for ad_set in payload["budget_split"]["ad_sets"])
    assert total == Decimal("250.00")


def test_markdown_output(fixture_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert main(["--input", str(fixture_path), "--format", "markdown"]) == 0
    out = capsys.readouterr().out
    assert out.startswith("# Campaign brief")
    assert "OUTCOME_LEADS" in out
    assert "LOWEST_COST_WITHOUT_CAP" in out


@pytest.mark.parametrize("budget", ["0.01", "0.02", "0.03", "5.00"])
def test_unfundable_budget_exits_two(
    budget: str, tmp_path: Path, minimal_raw: dict[str, Any], capsys: pytest.CaptureFixture[str]
) -> None:
    path = _write(tmp_path, {**minimal_raw, "weekly_budget": budget})
    assert main(["--input", str(path)]) == 2


@pytest.mark.parametrize("budget", ["0.01", "5.00"])
def test_unfundable_budget_stderr_is_a_one_line_error(
    budget: str, tmp_path: Path, minimal_raw: dict[str, Any], capsys: pytest.CaptureFixture[str]
) -> None:
    path = _write(tmp_path, {**minimal_raw, "weekly_budget": budget})
    main(["--input", str(path)])
    err = capsys.readouterr().err
    assert err.startswith("error:")
    assert "Traceback" not in err
    assert err.strip().count("\n") == 0


@pytest.mark.parametrize(
    "payload",
    [
        {},
        {"weekly_budget": "250"},
        {
            "product_offer": "x",
            "target_customer": "y",
            "weekly_budget": "abc",
            "geo": {"center_label": "c", "radius": "10"},
        },
        {
            "product_offer": "x",
            "target_customer": "y",
            "weekly_budget": "250",
            "geo": {"center_label": "c", "radius": "60"},
        },
        {
            "product_offer": "x",
            "target_customer": "y",
            "weekly_budget": "0.004",
            "geo": {"center_label": "c", "radius": "10"},
        },
        {
            "product_offer": "x",
            "target_customer": "y",
            "weekly_budget": "250",
            "geo": {"center_label": "c", "radius": "10"},
            "unexpected": 1,
        },
    ],
)
def test_bad_input_exits_two(
    payload: dict[str, Any], tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    path = _write(tmp_path, payload)
    assert main(["--input", str(path)]) == 2


@pytest.mark.parametrize("budget", ["abc", "0.004"])
def test_bad_input_stderr_has_no_traceback(
    budget: str, tmp_path: Path, minimal_raw: dict[str, Any], capsys: pytest.CaptureFixture[str]
) -> None:
    path = _write(tmp_path, {**minimal_raw, "weekly_budget": budget})
    main(["--input", str(path)])
    err = capsys.readouterr().err
    assert err.startswith("error:")
    assert "Traceback" not in err


def test_no_llm_flag_uses_rules(fixture_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert main(["--input", str(fixture_path), "--no-llm"]) == 0
    payload = json.loads(capsys.readouterr().out)
    assert payload["generated_by"] == "rules"
    assert any("needs-jordan" in warning for warning in payload["warnings"])


def test_non_object_json_exits_two(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    path = _write(tmp_path, [1, 2, 3])
    assert main(["--input", str(path)]) == 2
    assert capsys.readouterr().err.startswith("error:")


def test_missing_file_exits_two(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert main(["--input", str(tmp_path / "nope.json")]) == 2
    assert capsys.readouterr().err.startswith("error:")


def test_malformed_json_exits_two(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    path = tmp_path / "broken.json"
    path.write_text("{not json", encoding="utf-8")
    assert main(["--input", str(path)]) == 2
    assert "Traceback" not in capsys.readouterr().err


def test_json_float_budget_stays_exact(
    tmp_path: Path, minimal_raw: dict[str, Any], capsys: pytest.CaptureFixture[str]
) -> None:
    """A JSON float must be parsed as Decimal, not binary float."""
    raw = dict(minimal_raw)
    raw["weekly_budget"] = 250.0
    path = _write(tmp_path, raw)
    assert main(["--input", str(path)]) == 0
    payload = json.loads(capsys.readouterr().out)
    assert Decimal(payload["budget_split"]["weekly_total"]) == Decimal("250.00")


def test_needs_jordan_warning_when_no_provider_is_configured(
    fixture_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    main(["--input", str(fixture_path)])
    payload = json.loads(capsys.readouterr().out)
    assert any("needs-jordan" in warning for warning in payload["warnings"])


def test_sdk_missing_note_replaces_the_inaccurate_no_key_warning(
    fixture_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """With a key set but the optional SDK absent, the brief must not claim no key is set."""
    import importlib.util

    if importlib.util.find_spec("anthropic") is not None:
        pytest.skip("anthropic SDK installed; the missing-SDK path cannot be exercised")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key-not-real")
    assert main(["--input", str(fixture_path)]) == 0
    payload = json.loads(capsys.readouterr().out)
    assert not any("needs-jordan" in warning for warning in payload["warnings"])
    assert any("rule-based brief" in warning for warning in payload["warnings"])
    assert payload["generated_by"] == "rules"


def test_module_entrypoint_runs_as_a_subprocess(fixture_path: Path) -> None:
    """``python -m ads_pilot_engine.brief`` works as the README documents it."""
    env = {
        "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
        "PYTHONPATH": str(ENGINE_ROOT / "src"),
    }
    result = subprocess.run(
        [
            sys.executable,
            "-m",
            "ads_pilot_engine.brief",
            "--input",
            str(fixture_path),
            "--format",
            "json",
            "--no-llm",
        ],
        capture_output=True,
        text=True,
        env=env,
        check=False,
    )
    assert result.returncode == 0, result.stderr
    payload = json.loads(result.stdout)
    assert payload["objective"]["value"] == "OUTCOME_LEADS"


def test_module_entrypoint_reports_bad_input_with_exit_two(tmp_path: Path) -> None:
    path = _write(
        tmp_path,
        {
            "product_offer": "x",
            "target_customer": "y",
            "weekly_budget": "0.01",
            "geo": {"center_label": "c", "radius": "10"},
        },
    )
    env = {
        "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
        "PYTHONPATH": str(ENGINE_ROOT / "src"),
    }
    result = subprocess.run(
        [sys.executable, "-m", "ads_pilot_engine.brief", "--input", str(path)],
        capture_output=True,
        text=True,
        env=env,
        check=False,
    )
    assert result.returncode == 2
    assert result.stderr.startswith("error:")
    assert "Traceback" not in result.stderr
