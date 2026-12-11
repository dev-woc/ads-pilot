"""Fixtures for the campaign-brief tests. No network anywhere."""

from __future__ import annotations

import json
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from brief_helpers import (
    FIXTURE_PATH,
    GARBAGE_REPLY,
    OVER_CAP_REPLY,
    VALID_REPLY,
    FakeBriefLLM,
)

from ads_pilot_engine.brief import CampaignBriefInput


@pytest.fixture(autouse=True)
def _no_ambient_llm_provider(monkeypatch: pytest.MonkeyPatch) -> None:
    """Keep every test hermetic: no test may pick up a real provider key from the environment.

    Without this, a machine with ``ANTHROPIC_API_KEY`` (and the optional SDK) installed would
    have ``select_llm()`` build a live client and the CLI tests would attempt a network call.
    """
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("ADS_PILOT_LLM_MODEL", raising=False)


@pytest.fixture
def fixture_path() -> Path:
    return FIXTURE_PATH


@pytest.fixture
def daycare_raw() -> dict[str, Any]:
    """The daycare input as the CLI loads it (JSON floats parsed as Decimal)."""
    data = json.loads(FIXTURE_PATH.read_text(encoding="utf-8"), parse_float=Decimal)
    assert isinstance(data, dict)
    return data


@pytest.fixture
def daycare_input(daycare_raw: dict[str, Any]) -> CampaignBriefInput:
    return CampaignBriefInput.model_validate(daycare_raw)


@pytest.fixture
def minimal_raw() -> dict[str, Any]:
    return {
        "product_offer": "Daycare enrollment",
        "target_customer": "Parents of 0-5 year olds",
        "weekly_budget": "250",
        "goal": "minimize_cpa_leads",
        "geo": {"center_label": "Daycare Hub", "radius": "10", "distance_unit": "mile"},
    }


@pytest.fixture
def valid_llm() -> FakeBriefLLM:
    return FakeBriefLLM(VALID_REPLY)


@pytest.fixture
def garbage_llm() -> FakeBriefLLM:
    return FakeBriefLLM(GARBAGE_REPLY)


@pytest.fixture
def over_cap_llm() -> FakeBriefLLM:
    return FakeBriefLLM(OVER_CAP_REPLY)
