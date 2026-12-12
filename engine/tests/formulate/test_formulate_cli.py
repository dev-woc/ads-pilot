"""CLI behaviour: exit 0 on a valid formulation, exit 2 with a one-line error and no traceback.

Covers the Epic WAY-113 export path end to end: JSON stdout, Markdown stdout, ``--output`` to a
file, and every documented failure mode collapsing to a single ``error:`` line on stderr. The
subprocess tests confirm ``python -m ads_pilot_engine.formulate`` works as documented. No
network anywhere.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest

from ads_pilot_engine.creative.limits import MetaCopyLimits
from ads_pilot_engine.formulate.__main__ import build_parser, main
from ads_pilot_engine.formulate.pipeline import formulate

ENGINE_ROOT = Path(__file__).resolve().parents[2]


def _write(tmp_path: Path, payload: Any, name: str = "formulate.json") -> Path:
    path = tmp_path / name
    path.write_text(json.dumps(payload), encoding="utf-8")
    return path


def _run(argv: list[str]) -> tuple[int, str]:
    """Run ``main`` in-process, returning ``(exit_code, stderr)``."""
    import contextlib
    import io

    err = io.StringIO()
    with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(err):
        code = main(argv)
    return code, err.getvalue()


# --- success paths ------------------------------------------------------------


def test_daycare_fixture_exits_zero(fixture_path: Path) -> None:
    code, _ = _run(["--input", str(fixture_path), "--no-llm"])
    assert code == 0


def test_json_stdout_has_the_three_top_level_keys(
    fixture_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    assert main(["--input", str(fixture_path), "--no-llm"]) == 0
    payload = json.loads(capsys.readouterr().out)
    assert set(payload) == {"brief", "creative", "warnings"}


def test_json_stdout_keeps_money_exact(
    fixture_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    """``parse_float=Decimal`` on the way in means no binary float reaches the export."""
    main(["--input", str(fixture_path), "--no-llm"])
    payload = json.loads(capsys.readouterr().out)
    assert Decimal(payload["brief"]["budget_split"]["weekly_cap"]) == Decimal("250.00")
    total = sum(
        Decimal(ad_set["weekly_budget"]) for ad_set in payload["brief"]["budget_split"]["ad_sets"]
    )
    assert total == Decimal("250.00")


def test_json_stdout_carries_both_halves(
    fixture_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    main(["--input", str(fixture_path), "--no-llm"])
    payload = json.loads(capsys.readouterr().out)
    assert payload["brief"]["generated_by"] == "rules"
    assert payload["creative"]["generated_by"] == "templates"
    assert payload["creative"]["brief_objective"] == "OUTCOME_LEADS"


def test_warnings_is_a_json_list(fixture_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    main(["--input", str(fixture_path), "--no-llm"])
    payload = json.loads(capsys.readouterr().out)
    assert isinstance(payload["warnings"], list)
    assert any("needs-jordan" in warning for warning in payload["warnings"])


def test_json_is_the_default_format(fixture_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    main(["--input", str(fixture_path), "--no-llm"])
    assert json.loads(capsys.readouterr().out)["brief"]["generated_by"] == "rules"


def test_markdown_format_works(fixture_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert main(["--input", str(fixture_path), "--format", "markdown", "--no-llm"]) == 0
    out = capsys.readouterr().out
    assert out.startswith("# Campaign brief")
    assert "# Ad creative" in out
    assert "## Warnings" in out


def test_markdown_output_is_not_json(
    fixture_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    main(["--input", str(fixture_path), "--format", "markdown", "--no-llm"])
    out = capsys.readouterr().out
    with pytest.raises(json.JSONDecodeError):
        json.loads(out)


def test_output_writes_a_file_and_prints_nothing(
    fixture_path: Path, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    destination = tmp_path / "draft.json"
    assert main(["--input", str(fixture_path), "--output", str(destination), "--no-llm"]) == 0
    assert capsys.readouterr().out == ""
    assert set(json.loads(destination.read_text(encoding="utf-8"))) == {
        "brief",
        "creative",
        "warnings",
    }


def test_output_markdown_writes_markdown(
    fixture_path: Path, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    destination = tmp_path / "draft.md"
    assert (
        main(
            [
                "--input",
                str(fixture_path),
                "--format",
                "markdown",
                "--output",
                str(destination),
                "--no-llm",
            ]
        )
        == 0
    )
    assert destination.read_text(encoding="utf-8").startswith("# Campaign brief")


def test_output_matches_stdout_byte_for_byte(
    fixture_path: Path, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    """Redirecting stdout and using ``--output`` must produce the same export."""
    destination = tmp_path / "draft.json"
    main(["--input", str(fixture_path), "--no-llm"])
    printed = capsys.readouterr().out
    main(["--input", str(fixture_path), "--output", str(destination), "--no-llm"])
    assert destination.read_text(encoding="utf-8") == printed


def test_variants_flag_is_passed_through(
    fixture_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    main(["--input", str(fixture_path), "--variants", "1", "--no-llm"])
    payload = json.loads(capsys.readouterr().out)
    for ad_set in payload["creative"]["ad_sets"]:
        assert len(ad_set["headlines"]) <= 1


def test_policy_truncate_is_the_default_and_succeeds(fixture_path: Path) -> None:
    code, err = _run(["--input", str(fixture_path), "--no-llm"])
    assert code == 0
    assert err == ""


# --- failure modes: exit 2, one line, no traceback ----------------------------


@pytest.mark.parametrize(
    ("name", "raw"),
    [
        ("empty", {}),
        ("missing_fields", {"weekly_budget": "250"}),
        (
            "unparsable_money",
            {
                "product_offer": "Daycare",
                "target_customer": "Parents",
                "weekly_budget": "abc",
                "geo": {"center_label": "Hub", "radius": "10"},
            },
        ),
        (
            "radius_out_of_range",
            {
                "product_offer": "Daycare",
                "target_customer": "Parents",
                "weekly_budget": "250",
                "geo": {"center_label": "Hub", "radius": "60"},
            },
        ),
        (
            "sub_cent_money",
            {
                "product_offer": "Daycare",
                "target_customer": "Parents",
                "weekly_budget": "0.004",
                "geo": {"center_label": "Hub", "radius": "10"},
            },
        ),
    ],
)
def test_invalid_input_exits_two(name: str, raw: dict[str, Any], tmp_path: Path) -> None:
    path = _write(tmp_path, raw, f"{name}.json")
    code, err = _run(["--input", str(path), "--no-llm"])
    assert code == 2
    assert err.startswith("error:")
    assert "Traceback" not in err


def test_missing_file_exits_two_with_one_error_line(tmp_path: Path) -> None:
    code, err = _run(["--input", str(tmp_path / "nope.json")])
    assert code == 2
    assert err.startswith("error:")
    assert "Traceback" not in err
    assert err.strip().count("\n") == 0


def test_invalid_json_exits_two_with_one_error_line(tmp_path: Path) -> None:
    path = tmp_path / "broken.json"
    path.write_text("{not json", encoding="utf-8")
    code, err = _run(["--input", str(path), "--no-llm"])
    assert code == 2
    assert err.startswith("error:")
    assert "Traceback" not in err
    assert err.strip().count("\n") == 0


def test_non_object_json_exits_two(tmp_path: Path) -> None:
    path = _write(tmp_path, [1, 2, 3], "list.json")
    code, err = _run(["--input", str(path), "--no-llm"])
    assert code == 2
    assert err.startswith("error:")


def test_over_budget_input_exits_two_with_one_error_line(
    tmp_path: Path, minimal_raw: dict[str, Any]
) -> None:
    path = _write(tmp_path, {**minimal_raw, "weekly_budget": "0.01"})
    code, err = _run(["--input", str(path), "--no-llm"])
    assert code == 2
    assert err.startswith("error:")
    assert "Traceback" not in err
    assert err.strip().count("\n") == 0


def test_invalid_input_exits_two_with_one_error_line(
    tmp_path: Path, minimal_raw: dict[str, Any]
) -> None:
    path = _write(tmp_path, {**minimal_raw, "weekly_budget": "abc"})
    code, err = _run(["--input", str(path), "--no-llm"])
    assert code == 2
    assert err.startswith("error:")
    assert "Traceback" not in err
    assert err.strip().count("\n") == 0


def test_unknown_input_key_exits_two(tmp_path: Path, minimal_raw: dict[str, Any]) -> None:
    path = _write(tmp_path, {**minimal_raw, "unexpected": 1})
    code, err = _run(["--input", str(path), "--no-llm"])
    assert code == 2
    assert err.startswith("error:")


def test_invalid_variants_exits_two_with_one_error_line(
    fixture_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    code, err = _run(["--input", str(fixture_path), "--variants", "9", "--no-llm"])
    assert code == 2
    assert err.startswith("error:")
    assert "Traceback" not in err
    assert err.strip().count("\n") == 0


def test_unwritable_output_exits_two(tmp_path: Path, fixture_path: Path) -> None:
    """A bad ``--output`` path is an input error, not a crash."""
    code, err = _run(
        ["--input", str(fixture_path), "--output", str(tmp_path / "missing" / "x.json"), "--no-llm"]
    )
    assert code == 2
    assert err.startswith("error:")
    assert "Traceback" not in err


# --- reject policy ------------------------------------------------------------


def test_reject_policy_never_masks_a_brief_error(
    tmp_path: Path, minimal_raw: dict[str, Any]
) -> None:
    """A brief failure is reported as itself, whether or not the copy policy is strict."""
    path = _write(tmp_path, {**minimal_raw, "weekly_budget": "0.01"}, "over_budget.json")
    code, err = _run(["--input", str(path), "--policy", "reject", "--no-llm"])
    assert code == 2
    assert err.startswith("error:")
    assert "minimum for a single ad set" in err


def test_reject_policy_never_masks_an_invalid_input(
    tmp_path: Path, minimal_raw: dict[str, Any]
) -> None:
    path = _write(tmp_path, {**minimal_raw, "weekly_budget": "abc"}, "bad_money.json")
    code, err = _run(["--input", str(path), "--policy", "reject", "--no-llm"])
    assert code == 2
    assert err.startswith("error:")


def test_reject_policy_exits_two_when_template_copy_overruns(
    fixture_path: Path,
) -> None:
    """The daycare templates run past the default limits, so reject mode refuses the draft."""
    code, err = _run(["--input", str(fixture_path), "--policy", "reject", "--no-llm"])
    assert code == 2
    assert err.startswith("error:")
    assert "Traceback" not in err
    assert err.strip().count("\n") == 0


def test_reject_policy_exits_two_and_names_the_offending_field(fixture_path: Path) -> None:
    """The one-line error is the CopyLimitError's own message, not a generic wrapper."""
    code, err = _run(["--input", str(fixture_path), "--policy", "reject", "--no-llm"])
    assert code == 2
    assert "over the" in err
    assert "recommended limit" in err


def test_reject_policy_succeeds_when_the_copy_fits(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    """Reject is not a blanket failure: in-limit copy is accepted and exported."""
    short = {
        "product_offer": "Care",
        "target_customer": "Parents",
        "weekly_budget": "250",
        "goal": "minimize_cpa_leads",
        "geo": {"center_label": "Hub", "radius": "10", "distance_unit": "mile"},
    }
    path = _write(tmp_path, short, "short.json")
    assert main(["--input", str(path), "--policy", "reject", "--no-llm"]) == 0
    payload = json.loads(capsys.readouterr().out)
    assert set(payload) == {"brief", "creative", "warnings"}


def test_reject_policy_through_formulate_raises_copy_limit_error(
    fixture_path: Path, tmp_path: Path
) -> None:
    """The alternative to a CLI-level reject test: drive the same policy through the API.

    ``--policy reject`` with copy that fits is not reachable through the daycare fixture (its
    templates overrun the default limits), so the reject path is also pinned at the ``formulate``
    level with a limit tight enough to be unambiguous.
    """
    from ads_pilot_engine.creative import CopyLimitError

    raw = json.loads(fixture_path.read_text(encoding="utf-8"), parse_float=Decimal)
    with pytest.raises(CopyLimitError):
        formulate(raw, llm=None, policy="reject", limits=MetaCopyLimits(headline=5))


# --- provider handling --------------------------------------------------------


def test_no_llm_ignores_an_api_key_in_the_environment(
    fixture_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key-not-real")
    assert main(["--input", str(fixture_path), "--no-llm"]) == 0
    payload = json.loads(capsys.readouterr().out)
    assert payload["brief"]["generated_by"] == "rules"
    assert payload["creative"]["generated_by"] == "templates"


def test_no_llm_keeps_the_needs_jordan_warning(
    fixture_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key-not-real")
    main(["--input", str(fixture_path), "--no-llm"])
    payload = json.loads(capsys.readouterr().out)
    assert any("needs-jordan" in warning for warning in payload["warnings"])


def test_without_a_key_the_needs_jordan_warnings_are_kept(
    fixture_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    main(["--input", str(fixture_path)])
    payload = json.loads(capsys.readouterr().out)
    assert sum("needs-jordan" in warning for warning in payload["warnings"]) == 2


def test_sdk_missing_note_replaces_the_inaccurate_no_key_warnings(
    fixture_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """With a key set but the optional SDK absent, the draft must not claim no key is set."""
    import importlib.util

    if importlib.util.find_spec("anthropic") is not None:
        pytest.skip("anthropic SDK installed; the missing-SDK path cannot be exercised")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key-not-real")
    assert main(["--input", str(fixture_path)]) == 0
    payload = json.loads(capsys.readouterr().out)
    assert not any("needs-jordan" in warning for warning in payload["warnings"])
    assert any("rule-based brief" in warning for warning in payload["warnings"])
    assert payload["brief"]["generated_by"] == "rules"


def test_a_provider_note_replaces_the_no_key_warnings_and_is_appended(
    fixture_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """The provider-note fix, pinned without selecting a real provider.

    ``_select_provider`` is stubbed rather than allowed to build a live client: with the
    ``anthropic`` SDK installed, a set key makes ``select_llm()`` construct a real
    ``AnthropicBriefLLM`` and the CLI would attempt an outbound request. Stubbing is also what
    actually tests the contract - a key is present but the provider is unusable, so both
    generators' "no key set" warnings are wrong and must be replaced by the accurate note.
    """
    note = "LLM provider unavailable (no usable provider); using the rule-based brief."
    monkeypatch.setattr(
        "ads_pilot_engine.formulate.__main__._select_provider",
        lambda no_llm: (None, None if no_llm else note),
    )
    assert main(["--input", str(fixture_path)]) == 0
    payload = json.loads(capsys.readouterr().out)

    # Both no-key warnings are gone, because both would be false with a key set.
    assert not any("needs-jordan" in warning for warning in payload["warnings"])
    # ...and the accurate reason is present exactly once, at the end.
    assert payload["warnings"][-1] == note
    assert payload["warnings"].count(note) == 1
    # Degraded, not failed: the deterministic halves still produced a full draft.
    assert payload["brief"]["generated_by"] == "rules"
    assert payload["creative"]["generated_by"] == "templates"


def test_no_provider_note_leaves_the_needs_jordan_warnings_alone(
    fixture_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """With no note, the no-key warnings are accurate and must survive untouched."""
    monkeypatch.setattr(
        "ads_pilot_engine.formulate.__main__._select_provider", lambda no_llm: (None, None)
    )
    assert main(["--input", str(fixture_path)]) == 0
    payload = json.loads(capsys.readouterr().out)
    assert sum("needs-jordan" in warning for warning in payload["warnings"]) == 2


def test_the_provider_note_does_not_disturb_other_warnings(
    fixture_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """Only the "needs-jordan" warnings are dropped; the rest keep their order."""
    monkeypatch.setattr(
        "ads_pilot_engine.formulate.__main__._select_provider",
        lambda no_llm: (None, "provider note"),
    )
    main(["--input", str(fixture_path)])
    payload = json.loads(capsys.readouterr().out)
    kept = [w for w in payload["warnings"] if "needs-jordan" not in w and w != "provider note"]
    assert any("retargeting ad set is a placeholder" in w for w in kept)
    assert any("truncated to the" in w for w in kept)


# --- parser --------------------------------------------------------------------


def test_parser_defaults() -> None:
    args = build_parser().parse_args(["--input", "brief.json"])
    assert args.format == "json"
    assert args.no_llm is False
    assert args.variants == 3
    assert args.policy == "truncate"
    assert args.output is None


def test_parser_requires_input() -> None:
    with pytest.raises(SystemExit):
        build_parser().parse_args([])


def test_parser_rejects_an_unknown_format() -> None:
    with pytest.raises(SystemExit):
        build_parser().parse_args(["--input", "brief.json", "--format", "yaml"])


# --- module entry point --------------------------------------------------------


def _clean_env() -> dict[str, str]:
    return {
        "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
        "PYTHONPATH": str(ENGINE_ROOT / "src"),
    }


def test_module_entrypoint_runs_as_a_subprocess(fixture_path: Path) -> None:
    result = subprocess.run(
        [
            sys.executable,
            "-m",
            "ads_pilot_engine.formulate",
            "--input",
            str(fixture_path),
            "--format",
            "json",
            "--no-llm",
        ],
        capture_output=True,
        text=True,
        env=_clean_env(),
        check=False,
    )
    assert result.returncode == 0, result.stderr
    assert set(json.loads(result.stdout)) == {"brief", "creative", "warnings"}


def test_module_entrypoint_renders_markdown_as_a_subprocess(fixture_path: Path) -> None:
    result = subprocess.run(
        [
            sys.executable,
            "-m",
            "ads_pilot_engine.formulate",
            "--input",
            str(fixture_path),
            "--format",
            "markdown",
            "--no-llm",
        ],
        capture_output=True,
        text=True,
        env=_clean_env(),
        check=False,
    )
    assert result.returncode == 0, result.stderr
    assert result.stdout.startswith("# Campaign brief")
    assert "# Ad creative" in result.stdout


def test_module_entrypoint_reports_bad_input_with_exit_two(tmp_path: Path) -> None:
    result = subprocess.run(
        [
            sys.executable,
            "-m",
            "ads_pilot_engine.formulate",
            "--input",
            str(tmp_path / "nope.json"),
        ],
        capture_output=True,
        text=True,
        env=_clean_env(),
        check=False,
    )
    assert result.returncode == 2
    assert result.stderr.startswith("error:")
    assert "Traceback" not in result.stderr
