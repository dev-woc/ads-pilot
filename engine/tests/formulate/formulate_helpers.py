"""Shared helpers for the formulation tests. No network anywhere, no live provider.

A tiny fake ``BriefLLM`` lives here too, so this folder is self-contained: pytest imports test
modules by bare file name (there is no ``__init__.py`` in ``tests/``), and the brief and
creative test folders keep their own copies for the same reason.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

#: The shared daycare input fixture, owned by the brief tests.
DAYCARE_FIXTURE = Path(__file__).resolve().parents[1] / "brief" / "fixtures" / "daycare_hub.json"

#: A short-offer input, so template copy stays inside the default limits and only the
#: intentionally long templates need truncating.
MINIMAL_RAW: dict[str, Any] = {
    "product_offer": "Daycare enrollment",
    "target_customer": "Parents of 0-5 year olds",
    "weekly_budget": "250",
    "goal": "minimize_cpa_leads",
    "geo": {"center_label": "Daycare Hub", "radius": "10", "distance_unit": "mile"},
}

GARBAGE_REPLY = "not json at all {{{"

#: Ad set names the minimal input's rule-based brief always funds, in brief order.
EXPECTED_AD_SETS = ("broad-local", "interest-parents", "retargeting-placeholder")


class FakeLLM:
    """A ``BriefLLM`` returning canned text; records the prompts it was given.

    The same object can be handed to both generators, which is how the pipeline is tested: the
    seam is one protocol, so neither generator can tell this from a real provider. Pass a
    ``BaseException`` instance to simulate a provider that raises.
    """

    def __init__(self, reply: str | BaseException) -> None:
        self.reply = reply
        self.calls: list[tuple[str, str]] = []

    def complete_json(self, system: str, user: str) -> str:
        self.calls.append((system, user))
        if isinstance(self.reply, BaseException):
            raise self.reply
        return self.reply


def minimal_raw() -> dict[str, Any]:
    """A fresh copy of :data:`MINIMAL_RAW`, so a test can mutate its own."""
    return {**MINIMAL_RAW, "geo": dict(MINIMAL_RAW["geo"])}
