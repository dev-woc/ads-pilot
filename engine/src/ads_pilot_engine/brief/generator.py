"""Brief generation: deterministic plan first, optional LLM refinement on top.

Failure containment has two layers:

* the whole body sits in a single ``try/except ValidationError`` that converts a pydantic
  failure into a readable :class:`~ads_pilot_engine.brief.errors.BriefInputError`, so a bad
  input never leaks a bare ``ValidationError``;
* LLM refinement has its own inner ``except`` that degrades to the rule-based brief with a
  warning for *any* model failure - transport error, malformed JSON, invalid shapes, a
  proposal that overruns the cap, or a validation failure on the parsed output.

A :class:`SplitError` from the rule-based path is a genuine "this budget cannot fund an ad
set" answer, not a recoverable one, so it propagates as a :class:`BriefError`.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from decimal import Decimal, InvalidOperation
from typing import Any

from pydantic import ValidationError

from .allocator import Proposal, _to_cents, allocate
from .errors import BriefError, BriefInputError, SplitError
from .llm import BriefLLM
from .models import AudienceTargeting, CampaignBrief, CampaignBriefInput
from .rules import PLACEHOLDER_WARNING, drop_warning, plan

__all__ = ["generate_brief", "NO_LLM_WARNING"]

NO_LLM_WARNING = "needs-jordan: no LLM provider key set; rule-based brief"

_SYSTEM_PROMPT = (
    "You are an experienced Meta ads strategist. You refine campaign briefs for a local "
    "daycare's lead-generation campaigns. Reply with a single JSON object only, no prose, "
    "no markdown fences."
)

_USER_TEMPLATE = """Refine the audience targeting for this campaign brief.

Product/offer: {product_offer}
Target customer: {target_customer}
Weekly budget (USD, hard cap): {weekly_budget}
Goal: cost per qualified lead (tour request / enrollment inquiry)
Service area: {radius} {unit}(s) around {center}

Reply with JSON of exactly this shape:
{{
  "ad_sets": [
    {{
      "name": "short slug",
      "weight": 50,
      "age_min": 18,
      "age_max": 65,
      "genders": ["..."],
      "interests": ["..."],
      "placements": ["..."],
      "reasoning": "why this audience"
    }}
  ],
  "reasoning": "why this split"
}}

Rules: 2-3 ad sets; weights are relative and need not sum to 100; do not propose budgets;
keep every ad set wide enough to be worth running.
"""

_UNIT_NOUN = {"mile": "mile", "kilometer": "kilometer"}


def _parse_ad_sets(payload: Any, input: CampaignBriefInput) -> list[Proposal]:
    """Turn LLM JSON into allocator proposals. Raises on any shape problem."""
    if not isinstance(payload, dict):
        raise BriefError("LLM reply was not a JSON object")
    raw_ad_sets = payload.get("ad_sets")
    if not isinstance(raw_ad_sets, list) or not raw_ad_sets:
        raise BriefError("LLM reply has no non-empty 'ad_sets' list")

    proposed_cents = 0
    has_explicit_budget = False
    proposals: list[Proposal] = []
    for index, raw in enumerate(raw_ad_sets):
        if not isinstance(raw, dict):
            raise BriefError(f"LLM ad set #{index + 1} is not a JSON object")
        name = str(raw.get("name") or f"llm-ad-set-{index + 1}")
        try:
            weight = Decimal(str(raw.get("weight", 1)))
        except (InvalidOperation, TypeError, ValueError) as exc:
            raise BriefError(f"LLM ad set {name!r} has an unusable weight") from exc
        # A weight the allocator cannot use is an LLM mistake, not a bad user input, so it
        # is raised as a BriefError and caught by the fallback below.
        if not weight.is_finite() or weight <= 0:
            raise BriefError(f"LLM ad set {name!r} has a non-positive weight {raw.get('weight')!r}")

        if raw.get("weekly_budget") is not None:
            try:
                hint = CampaignBriefInput.model_validate(
                    {**input.model_dump(), "weekly_budget": raw["weekly_budget"]}
                ).weekly_budget
            except ValidationError as exc:
                raise BriefError(f"LLM ad set {name!r} proposed an invalid budget") from exc
            proposed_cents += _to_cents(hint)
            has_explicit_budget = True

        audience = AudienceTargeting(
            age_min=raw.get("age_min", 18),
            age_max=raw.get("age_max", 65),
            genders=list(raw.get("genders") or []),
            interests=list(raw.get("interests") or []),
            placements=list(raw.get("placements") or []),
            geo=input.geo,
            reasoning=raw.get("reasoning") or "LLM-proposed audience.",
        )
        proposals.append(
            Proposal(
                name=name,
                audience=audience,
                weight=weight,
                reasoning=raw.get("reasoning") or "LLM-proposed ad set.",
            )
        )

    # The LLM is not trusted to set budgets. If it proposed explicit ones that overrun the
    # cap, that is an over-cap proposal and the caller falls back to the rule-based brief.
    cap_cents = _to_cents(input.weekly_budget)
    if has_explicit_budget and proposed_cents > cap_cents:
        raise SplitError(
            f"LLM proposed {proposed_cents} cents of weekly ad-set budget, over the "
            f"{cap_cents} cent weekly cap"
        )
    return proposals


def _refined_brief(base: CampaignBrief, input: CampaignBriefInput, llm: BriefLLM) -> CampaignBrief:
    """Ask the LLM to refine audiences, then rebalance under the same cap."""
    prompt = _USER_TEMPLATE.format(
        product_offer=input.product_offer,
        target_customer=input.target_customer,
        weekly_budget=input.weekly_budget,
        radius=input.geo.radius,
        unit=_UNIT_NOUN[input.geo.distance_unit],
        center=input.geo.center_label,
    )
    raw = llm.complete_json(_SYSTEM_PROMPT, prompt)
    try:
        payload = json.loads(raw)
    except (json.JSONDecodeError, TypeError) as exc:
        raise BriefError(f"LLM reply was not valid JSON: {exc}") from exc

    proposals = _parse_ad_sets(payload, input)
    reasoning = str(payload.get("reasoning") or base.budget_split.reasoning)
    # Budgets are recomputed locally under the same cap; the LLM never sets them itself.
    budget_split = allocate(input.weekly_budget, proposals, reasoning=reasoning)

    # The base brief's warnings describe the *rule-based* ad sets, which the LLM has just
    # replaced; carrying them over would name ad sets that are no longer in this brief.
    names = [ad_set.name for ad_set in budget_split.ad_sets]
    warnings = [drop_warning(len(proposals), len(budget_split.ad_sets))]
    if any("retargeting" in name for name in names):
        warnings.append(PLACEHOLDER_WARNING)
    warnings.append(
        "Audience targeting was refined by an LLM; budgets were recomputed locally so the "
        "weekly cap still holds. Review the reasoning before entering it into Ads Manager."
    )
    return CampaignBrief(
        input=input,
        objective=base.objective,
        budget_split=budget_split,
        bidding=base.bidding,
        generated_by="llm",
        warnings=[warning for warning in warnings if warning],
    )


def _fallback(base: CampaignBrief, exc: BaseException) -> CampaignBrief:
    warning = (
        f"LLM refinement failed ({type(exc).__name__}: {exc}); fell back to the rule-based brief."
    )
    return base.model_copy(update={"warnings": [*base.warnings, warning]})


def generate_brief(
    raw: CampaignBriefInput | Mapping[str, Any],
    llm: BriefLLM | None = None,
) -> CampaignBrief:
    """Validate ``raw``, plan a brief, and optionally refine it with ``llm``.

    Raises :class:`BriefInputError` for invalid input and :class:`SplitError` when the
    weekly budget cannot fund a single ad set.
    """
    try:
        input = (
            raw if isinstance(raw, CampaignBriefInput) else CampaignBriefInput.model_validate(raw)
        )

        # A SplitError raised here is a real "cannot fund this budget" answer and
        # propagates untouched.
        base = plan(input)

        if llm is None:
            return base.model_copy(update={"warnings": [*base.warnings, NO_LLM_WARNING]})

        try:
            return _refined_brief(base, input, llm)
        except Exception as exc:  # noqa: BLE001 - any LLM/SDK failure must degrade, not crash
            # Covers transport errors, malformed JSON, bad shapes, the LLM's own over-cap
            # proposal and validation failures on the parsed output. The rule-based
            # SplitError was raised by ``plan`` above and never reaches this block.
            return _fallback(base, exc)
    except ValidationError as exc:
        raise BriefInputError(_readable(exc), errors=exc) from exc


def _readable(exc: ValidationError) -> str:
    """Readable summary of a pydantic ``ValidationError``."""
    parts: list[str] = []
    for error in exc.errors():
        location = ".".join(str(item) for item in error.get("loc", ())) or "<root>"
        parts.append(f"{location}: {error.get('msg', 'invalid value')}")
    return "invalid campaign brief input; " + "; ".join(parts)
