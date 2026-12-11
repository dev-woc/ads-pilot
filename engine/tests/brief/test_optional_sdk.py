"""The optional ``anthropic`` extra must never be required to import or run the package."""

from __future__ import annotations

import importlib
import subprocess
import sys
from pathlib import Path

import pytest

from ads_pilot_engine.brief import AnthropicBriefLLM, LLMUnavailableError
from ads_pilot_engine.brief.__main__ import _select_provider

ENGINE_ROOT = Path(__file__).resolve().parents[2]


def test_importing_the_package_does_not_require_anthropic() -> None:
    """``ads_pilot_engine.brief`` imports cleanly with the SDK absent from site-packages."""
    module = importlib.import_module("ads_pilot_engine.brief")
    assert module.generate_brief is not None


def test_anthropic_is_not_a_core_dependency() -> None:
    pyproject = (ENGINE_ROOT / "pyproject.toml").read_text(encoding="utf-8")
    core = pyproject.split("[project.optional-dependencies]")[0]
    assert "anthropic" not in core
    assert 'llm = ["anthropic"]' in pyproject


def test_llm_extra_is_declared_and_optional() -> None:
    import tomllib

    with (ENGINE_ROOT / "pyproject.toml").open("rb") as fh:
        data = tomllib.load(fh)
    assert data["project"]["optional-dependencies"]["llm"] == ["anthropic"]
    assert not any("anthropic" in dep for dep in data["project"]["dependencies"])


@pytest.mark.skipif(
    importlib.util.find_spec("anthropic") is not None,
    reason="anthropic SDK is installed; the missing-SDK path cannot be exercised",
)
def test_constructing_without_the_sdk_raises_a_brief_error() -> None:
    with pytest.raises(LLMUnavailableError) as info:
        AnthropicBriefLLM(api_key="test-key-not-real")
    assert ".[llm]" in str(info.value)


@pytest.mark.skipif(
    importlib.util.find_spec("anthropic") is not None,
    reason="anthropic SDK is installed; the missing-SDK path cannot be exercised",
)
def test_cli_degrades_to_rules_when_sdk_is_missing(tmp_path: Path) -> None:
    brief = tmp_path / "brief.json"
    brief.write_text(
        '{"product_offer": "Daycare enrollment", "target_customer": "Parents", '
        '"weekly_budget": "250", "geo": {"center_label": "c", "radius": "10"}}',
        encoding="utf-8",
    )
    result = subprocess.run(
        [
            sys.executable,
            "-m",
            "ads_pilot_engine.brief",
            "--input",
            str(brief),
        ],
        capture_output=True,
        text=True,
        env={
            "PATH": "/usr/bin:/bin",
            "ANTHROPIC_API_KEY": "test-key-not-real",
            "PYTHONPATH": str(ENGINE_ROOT / "src"),
        },
        check=False,
    )
    assert result.returncode == 0, result.stderr
    assert result.stderr == ""
    assert '"generated_by": "rules"' in result.stdout


def test_select_provider_without_a_key_returns_none_and_no_note(monkeypatch) -> None:
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    llm, note = _select_provider(no_llm=False)
    assert llm is None
    assert note is None


def test_select_provider_no_llm_flag_skips_provider_lookup(monkeypatch) -> None:
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key-not-real")
    llm, note = _select_provider(no_llm=True)
    assert llm is None
    assert note is None
