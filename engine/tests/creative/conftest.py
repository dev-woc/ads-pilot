"""Fixtures for the creative tests. No network anywhere, no live provider.

The minimal input dict is written inline rather than imported from ``tests/brief`` so this
folder stays self-contained: the two test folders share no helper module, and pytest imports
test files by bare file name here (there is no ``__init__.py``).
"""

from __future__ import annotations

from typing import Any

import pytest
from creative_helpers import EXPECTED_AD_SETS, FakeCreativeLLM, llm_reply

from ads_pilot_engine.brief import CampaignBrief, generate_brief

MINIMAL_RAW: dict[str, Any] = {
    "product_offer": "Daycare enrollment",
    "target_customer": "Parents of 0-5 year olds",
    "weekly_budget": "250",
    "goal": "minimize_cpa_leads",
    "geo": {"center_label": "Daycare Hub", "radius": "10", "distance_unit": "mile"},
}


@pytest.fixture(autouse=True)
def _no_ambient_llm_provider(monkeypatch: pytest.MonkeyPatch) -> None:
    """Keep every test hermetic: no test may pick up a real provider key from the environment.

    Without this, a machine with ``ANTHROPIC_API_KEY`` (and the optional SDK) installed could
    have a provider selected underneath a test that assumed template-based generation.
    """
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("ADS_PILOT_LLM_MODEL", raising=False)


@pytest.fixture
def minimal_raw() -> dict[str, Any]:
    """A fresh copy of the minimal brief input, so a test can mutate its own."""
    return {**MINIMAL_RAW, "geo": dict(MINIMAL_RAW["geo"])}


@pytest.fixture
def brief(minimal_raw: dict[str, Any]) -> CampaignBrief:
    return generate_brief(minimal_raw)


@pytest.fixture
def expected_ad_set_names(brief: CampaignBrief) -> list[str]:
    """The ad set names the brief actually funded, in brief order."""
    names = [ad_set.name for ad_set in brief.budget_split.ad_sets]
    assert names == list(EXPECTED_AD_SETS), names
    return names


@pytest.fixture
def valid_llm() -> FakeCreativeLLM:
    return FakeCreativeLLM(llm_reply())


@pytest.fixture
def garbage_llm() -> FakeCreativeLLM:
    return FakeCreativeLLM("not json at all {{{")
