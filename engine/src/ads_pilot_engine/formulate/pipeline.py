"""The end-to-end formulation pipeline: one input, one combined draft.

:func:`formulate` is the single entry point Epic WAY-113 asks for. It runs the already-tested
brief generator, feeds the resulting brief to the creative generator, and returns both outputs
in one :class:`~ads_pilot_engine.formulate.models.CampaignFormulation` with a merged warning
list.

**Failure containment.** This module deliberately adds none. Both generators already contain
their own failures - a bad input becomes a
:class:`~ads_pilot_engine.brief.errors.BriefInputError`, an unfundable budget a ``SplitError``,
a bad ``variants`` value a
:class:`~ads_pilot_engine.creative.errors.CreativeInputError`, and every *LLM* problem degrades
inside the generator that owns it. What is left to reach this function is a genuine "this draft
cannot be generated" answer: over-long copy under ``policy="reject"``
(:class:`~ads_pilot_engine.creative.errors.CopyLimitError`), an unusable brief or an unusable
argument. All of those propagate untouched, so a caller sees the specific error rather than a
formulation with a plausible-looking gap in it.

Nothing here calls a live ads API, uploads an asset or moves budget. The result is a draft for a
human to review and enter into Ads Manager by hand.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import Any

from ..brief.generator import generate_brief
from ..brief.llm import BriefLLM
from ..brief.models import CampaignBriefInput
from ..creative.generator import generate_creative
from ..creative.limits import META_LIMITS, MetaCopyLimits, Policy
from .models import CampaignFormulation

__all__ = ["formulate", "merge_warnings"]


def merge_warnings(*groups: Iterable[str]) -> list[str]:
    """Concatenate warning groups, dropping exact duplicates but preserving first-seen order.

    Warnings are prose, so only *exact* repeats are collapsed: the two "needs-jordan" warnings
    the generators emit without a provider key say different things (rule-based brief vs
    template-based creative) and are both kept.
    """
    merged: list[str] = []
    seen: set[str] = set()
    for group in groups:
        for warning in group:
            if warning not in seen:
                seen.add(warning)
                merged.append(warning)
    return merged


def formulate(
    raw: CampaignBriefInput | Mapping[str, Any],
    llm: BriefLLM | None = None,
    *,
    variants: int = 3,
    policy: Policy = "truncate",
    limits: MetaCopyLimits = META_LIMITS,
) -> CampaignFormulation:
    """Draft a campaign brief and its ad creative from ``raw``, as one combined draft.

    The brief is generated first and its *whole* model - audience reasoning, ad set names and
    order, budgets - is what the creative generator works from, so the two halves cannot drift
    apart: the creative always covers exactly the ad sets the brief funded, in brief order.

    ``llm`` is the same provider seam both generators use; pass ``None`` for the fully
    deterministic rule-based brief and template-based creative. ``variants``, ``policy`` and
    ``limits`` are passed straight through to
    :func:`~ads_pilot_engine.creative.generator.generate_creative`.

    Raises :class:`~ads_pilot_engine.brief.errors.BriefError` and
    :class:`~ads_pilot_engine.creative.errors.CreativeError` - including
    :class:`~ads_pilot_engine.creative.errors.CopyLimitError` when ``policy="reject"`` meets
    copy past its field's recommended length.
    """
    brief = generate_brief(raw, llm=llm)
    creative = generate_creative(
        brief,
        llm=llm,
        variants=variants,
        policy=policy,
        limits=limits,
    )
    return CampaignFormulation(
        brief=brief,
        creative=creative,
        warnings=merge_warnings(brief.warnings, creative.warnings),
    )
