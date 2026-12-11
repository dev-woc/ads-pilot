"""Shared helpers for the campaign-brief tests. No network anywhere."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

FIXTURE_PATH = Path(__file__).parent / "fixtures" / "daycare_hub.json"


class FakeBriefLLM:
    """A ``BriefLLM`` returning canned text; records the prompts it was given."""

    def __init__(self, reply: str | BaseException) -> None:
        self.reply = reply
        self.calls: list[tuple[str, str]] = []

    def complete_json(self, system: str, user: str) -> str:
        self.calls.append((system, user))
        if isinstance(self.reply, BaseException):
            raise self.reply
        return self.reply


def _valid_payload() -> dict[str, Any]:
    return {
        "ad_sets": [
            {
                "name": "llm-broad-local",
                "weight": 60,
                "age_min": 25,
                "age_max": 45,
                "genders": [],
                "interests": ["parenting", "daycare"],
                "placements": ["facebook feed"],
                "reasoning": "Broad local parents of young children.",
            },
            {
                "name": "llm-interest-narrow",
                "weight": 40,
                "age_min": 28,
                "age_max": 40,
                "genders": [],
                "interests": ["preschool"],
                "placements": ["instagram feed"],
                "reasoning": "Narrow interest audience to test against broad.",
            },
        ],
        "reasoning": "Weighted toward broad delivery with a narrower test ad set.",
    }


def _over_cap_payload() -> dict[str, Any]:
    payload = _valid_payload()
    for ad_set in payload["ad_sets"]:
        ad_set["weekly_budget"] = "200"
    return payload


VALID_REPLY = json.dumps(_valid_payload())
GARBAGE_REPLY = "not json at all {{{"
OVER_CAP_REPLY = json.dumps(_over_cap_payload())
