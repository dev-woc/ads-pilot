"""Fixtures for the formulation tests. No network anywhere, no live provider.

The daycare input fixture is *referenced* from ``tests/brief`` rather than copied, so the
pipeline is tested against exactly the same input the brief generator is (``$250``/week,
``minimize_cpa_leads``, a 10-mile radius around ``Daycare Hub, Springfield``). The fake LLM
lives in ``formulate_helpers`` because pytest imports test modules by bare file name here.
"""

from __future__ import annotations

import json
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from formulate_helpers import (
    DAYCARE_FIXTURE,
    EXPECTED_AD_SETS,
    GARBAGE_REPLY,
    MINIMAL_RAW,
    FakeLLM,
)

from ads_pilot_engine.creative.limits import META_LIMITS, MetaCopyLimits
from ads_pilot_engine.formulate import CampaignFormulation, formulate


@pytest.fixture(autouse=True)
def _no_ambient_llm_provider(monkeypatch: pytest.MonkeyPatch) -> None:
    """Keep every test hermetic: no test may pick up a real provider key from the environment.

    Without this, a machine with ``ANTHROPIC_API_KEY`` (and the optional SDK) installed could
    have a provider selected underneath a test that assumed template-based generation, and the
    CLI tests would attempt a network call.
    """
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("ADS_PILOT_LLM_MODEL", raising=False)


@pytest.fixture
def fixture_path() -> Path:
    """The shared daycare input file, as the CLI would be pointed at it."""
    return DAYCARE_FIXTURE


@pytest.fixture
def daycare_raw() -> dict[str, Any]:
    """The daycare input as the CLI loads it (JSON floats parsed as Decimal)."""
    data = json.loads(DAYCARE_FIXTURE.read_text(encoding="utf-8"), parse_float=Decimal)
    assert isinstance(data, dict)
    return data


@pytest.fixture
def minimal_raw() -> dict[str, Any]:
    """A fresh copy of the minimal input, so a test can mutate its own."""
    return {**MINIMAL_RAW, "geo": dict(MINIMAL_RAW["geo"])}


@pytest.fixture
def daycare_formulation(daycare_raw: dict[str, Any]) -> CampaignFormulation:
    """The fully deterministic formulation of the daycare fixture."""
    return formulate(daycare_raw, llm=None)


@pytest.fixture
def expected_ad_set_names() -> list[str]:
    """The ad set names the rule-based brief funds, in brief order."""
    return list(EXPECTED_AD_SETS)


@pytest.fixture
def wide_limits() -> MetaCopyLimits:
    """Limits loose enough that no template copy is truncated, so ``variants`` is exact."""
    return MetaCopyLimits(primary_text=1000, headline=1000, description=1000)


@pytest.fixture
def default_limits() -> MetaCopyLimits:
    return META_LIMITS


@pytest.fixture
def garbage_llm() -> FakeLLM:
    """A provider that answers with something that is not JSON at all."""
    return FakeLLM(GARBAGE_REPLY)


@pytest.fixture
def raising_llm() -> FakeLLM:
    """A provider that raises, as a transport error or auth failure would."""
    return FakeLLM(RuntimeError("provider unreachable"))
