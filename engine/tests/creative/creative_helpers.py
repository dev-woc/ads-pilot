"""Shared helpers for the creative tests. No network anywhere, no live provider."""

from __future__ import annotations

import json
from typing import Any

#: Ad set names the minimal brief in ``conftest.py`` always funds.
EXPECTED_AD_SETS = ("broad-local", "interest-parents", "retargeting-placeholder")


class FakeCreativeLLM:
    """A ``BriefLLM`` returning canned text; records the prompts it was given.

    Same seam as :class:`ads_pilot_engine.brief.llm.BriefLLM`, so the generator cannot tell it
    apart from the real provider. Pass a ``BaseException`` instance to simulate a provider that
    raises (a transport error, a timeout, an auth failure).
    """

    def __init__(self, reply: str | BaseException) -> None:
        self.reply = reply
        self.calls: list[tuple[str, str]] = []

    def complete_json(self, system: str, user: str) -> str:
        self.calls.append((system, user))
        if isinstance(self.reply, BaseException):
            raise self.reply
        return self.reply


def _concept(kind: str) -> dict[str, Any]:
    concept: dict[str, Any] = {
        "format": kind,
        "title": f"LLM {kind} concept",
        "visual_direction": "A real morning in the room, shot on a phone, no stock footage.",
        "composition": "Vertical frame, clear band across the top for the headline.",
        "on_screen_text": "Enrolling now",
        "rationale": "Shows the rooms a parent is actually deciding about.",
    }
    if kind == "video":
        concept["duration_seconds"] = 15
    return concept


def _entry(name: str, variants: int, *, long_headline: bool = False) -> dict[str, Any]:
    """One in-limit ad set entry. ``long_headline`` pushes the first headline past 40 chars."""
    headlines = [f"Headline {index} for {name}" for index in range(1, variants + 1)]
    if long_headline:
        headlines[0] = f"A deliberately long headline that runs well past the limit for {name}"
    return {
        "name": name,
        "primary_texts": [f"Primary text {index} for {name}." for index in range(1, variants + 1)],
        "headlines": headlines,
        "descriptions": [f"Desc {index} {name}"[:30] for index in range(1, variants + 1)],
        "concepts": [_concept("image"), _concept("video")],
    }


def llm_reply(
    names: tuple[str, ...] = EXPECTED_AD_SETS,
    variants: int = 3,
    *,
    long_headline: bool = False,
) -> str:
    """A well-formed LLM reply covering every ad set in ``names``.

    ``long_headline`` makes the *first* ad set return one headline past the 40-character limit,
    so the truncate/reject policy can be exercised on LLM copy.
    """
    payload = {
        "ad_sets": [
            _entry(name, variants, long_headline=long_headline and index == 0)
            for index, name in enumerate(names)
        ]
    }
    return json.dumps(payload)


def llm_reply_missing_an_ad_set() -> str:
    """A well-formed reply that silently skips the last ad set; must be treated as a failure."""
    return llm_reply(names=EXPECTED_AD_SETS[:-1])


GARBAGE_REPLY = "not json at all {{{"
