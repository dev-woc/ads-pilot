"""Ad creative generation: deterministic templates first, optional LLM copy on top.

The shape mirrors :mod:`ads_pilot_engine.brief.generator`, including the failure containment:

* the body sits in a single ``try/except ValidationError`` that converts a pydantic failure
  into a readable :class:`~ads_pilot_engine.creative.errors.CreativeInputError`, so a bad
  brief or a bad ``variants`` value never leaks a bare ``ValidationError``;
* the LLM step has its own inner ``except`` that degrades to the template copy with a warning
  for *any* model failure - transport error, malformed JSON, a wrong shape, a missing ad set,
  an over-long variant list, or a validation failure on the parsed reply.

The one thing that is deliberately **not** an LLM failure is over-long copy. Length is a
content policy, not a transport problem, so LLM copy goes through exactly the same
:func:`~ads_pilot_engine.creative.limits.enforce` call as template copy: ``truncate`` cuts it
and warns, ``reject`` raises :class:`~ads_pilot_engine.creative.errors.CopyLimitError`.

Nothing here calls a live ads API, uploads an asset or writes to Meta. Output is a draft for
a human to edit.
"""

from __future__ import annotations

import json
from typing import Any, Literal

from pydantic import ValidationError

from ..brief.llm import BriefLLM
from ..brief.models import CampaignBrief
from .errors import CreativeError, CreativeInputError
from .limits import META_LIMITS, MetaCopyLimits, Policy, enforce, normalize
from .models import AdSetCreative, ConceptBrief, CopyVariant, CreativeSet
from .templates import RawAdSetCopy, build_raw

__all__ = ["NO_LLM_CREATIVE_WARNING", "generate_creative"]

NO_LLM_CREATIVE_WARNING = "needs-jordan: no LLM provider key set; template-based creative"

#: ``(raw attribute, copy field)`` in the order warnings and limits are handled.
_COPY_FIELDS: tuple[tuple[str, str], ...] = (
    ("headlines", "headline"),
    ("primary_texts", "primary_text"),
    ("descriptions", "description"),
)

_SYSTEM_PROMPT = (
    "You are a Meta ads copywriter for a local daycare's lead-generation campaigns. Reply "
    "with a single JSON object only, no prose, no markdown fences. Write in plain, concrete "
    "language a parent would recognise; no hype, no exclamation marks, no emoji."
)

_USER_TEMPLATE = """Write Meta ad copy for every ad set in this campaign brief.

Product/offer: {product_offer}
Target customer: {target_customer}
Service area: {radius} {unit}(s) around {center}
Campaign objective: {objective}
Distinct variants wanted per field: {variants}

Ad sets:
{ad_sets}

Character limits (Meta cuts longer text off, so stay inside them):
- primary_text: {primary_text}
- headline: {headline}
- description: {description}

Reply with JSON of exactly this shape, one entry per ad set, using the ad set names above
verbatim:
{{
  "ad_sets": [
    {{
      "name": "ad set name, copied exactly",
      "primary_texts": ["...", "..."],
      "headlines": ["...", "..."],
      "descriptions": ["...", "..."],
      "concepts": [
        {{
          "format": "image",
          "title": "short name for the concept",
          "visual_direction": "what the frame shows",
          "composition": "framing, crop and where the text sits",
          "on_screen_text": "the words burned into the frame",
          "rationale": "why this creative should earn the click"
        }},
        {{
          "format": "video",
          "title": "short name for the concept",
          "visual_direction": "what the shots show",
          "composition": "framing, crop and where the text sits",
          "on_screen_text": "the words burned into the frame",
          "duration_seconds": 15,
          "rationale": "why this creative should earn the click"
        }}
      ]
    }}
  ]
}}

Rules: at most {variants} distinct variants per field per ad set; at least one "image" and
one "video" concept per ad set; concepts are text descriptions only - never include an image
URL, asset id, file path or uploaded media handle; do not propose budgets.
"""


def _normalize(text: str) -> str:
    """Whitespace-normalized copy: the form :func:`enforce` returns when text already fits."""
    return " ".join(text.split())


def _strings(entry: dict[str, Any], key: str, ad_set_name: str) -> list[str]:
    """The non-empty strings under ``key``; raises when the field is missing or empty."""
    value = entry.get(key)
    if not isinstance(value, list) or not value:
        raise CreativeError(f"LLM reply for ad set {ad_set_name!r} has no non-empty {key!r} list")
    out: list[str] = []
    for item in value:
        if not isinstance(item, str) or not item.strip():
            raise CreativeError(
                f"LLM reply for ad set {ad_set_name!r} has a blank {key!r} entry: {item!r}"
            )
        out.append(item)
    return out


def _concepts(entry: dict[str, Any], ad_set_name: str) -> list[ConceptBrief]:
    """Parse the LLM's concepts. Raises :class:`CreativeError` on any shape or model problem."""
    raw_concepts = entry.get("concepts")
    if not isinstance(raw_concepts, list) or not raw_concepts:
        raise CreativeError(f"LLM reply for ad set {ad_set_name!r} has no non-empty 'concepts'")
    concepts: list[ConceptBrief] = []
    for index, raw in enumerate(raw_concepts):
        if not isinstance(raw, dict):
            raise CreativeError(f"LLM concept #{index + 1} for {ad_set_name!r} is not an object")
        try:
            concepts.append(ConceptBrief.model_validate(raw))
        except ValidationError as exc:
            raise CreativeError(
                f"LLM concept #{index + 1} for ad set {ad_set_name!r} is invalid: {exc}"
            ) from exc
    return concepts


def _raw_from_llm(
    brief: CampaignBrief,
    llm: BriefLLM,
    variants: int,
    limits: MetaCopyLimits,
) -> dict[str, RawAdSetCopy]:
    """Ask the LLM for copy per ad set, keyed by ad set name.

    Raises :class:`CreativeError` for any transport, JSON, shape or model problem; the caller
    turns that into a fallback to templates. Text length is *not* checked here - over-long LLM
    copy is a policy question, and is answered by :func:`enforce` further down.
    """
    ad_sets = brief.budget_split.ad_sets
    prompt = _USER_TEMPLATE.format(
        product_offer=brief.input.product_offer,
        target_customer=brief.input.target_customer,
        radius=brief.input.geo.radius,
        unit=brief.input.geo.distance_unit,
        center=brief.input.geo.center_label,
        objective=brief.objective.value,
        variants=variants,
        ad_sets="\n".join(
            f"- {ad_set.name}: ages {ad_set.audience.age_min}-{ad_set.audience.age_max}, "
            f"interests {', '.join(ad_set.audience.interests) or '(none)'}"
            for ad_set in ad_sets
        ),
        primary_text=limits.primary_text,
        headline=limits.headline,
        description=limits.description,
    )

    raw = llm.complete_json(_SYSTEM_PROMPT, prompt)
    try:
        payload = json.loads(raw)
    except (json.JSONDecodeError, TypeError) as exc:
        raise CreativeError(f"LLM reply was not valid JSON: {exc}") from exc
    if not isinstance(payload, dict):
        raise CreativeError("LLM reply was not a JSON object")
    raw_ad_sets = payload.get("ad_sets")
    if not isinstance(raw_ad_sets, list) or not raw_ad_sets:
        raise CreativeError("LLM reply has no non-empty 'ad_sets' list")

    expected = [ad_set.name for ad_set in ad_sets]
    entries: dict[str, dict[str, Any]] = {}
    for index, entry in enumerate(raw_ad_sets):
        if not isinstance(entry, dict):
            raise CreativeError(f"LLM ad set #{index + 1} is not a JSON object")
        name = entry.get("name")
        if not isinstance(name, str) or name not in expected:
            raise CreativeError(
                f"LLM ad set #{index + 1} has name {name!r}, which is not one of the brief's "
                f"ad sets {expected}"
            )
        entries[name] = entry

    missing = [name for name in expected if name not in entries]
    if missing:
        raise CreativeError(f"LLM reply is missing copy for ad set(s) {missing}")

    return {
        name: RawAdSetCopy(
            ad_set_name=name,
            # The prompt asks for at most ``variants``; a longer list is capped rather than
            # treated as a failure, because the extra strings are usable.
            headlines=tuple(_strings(entries[name], "headlines", name)[:variants]),
            primary_texts=tuple(_strings(entries[name], "primary_texts", name)[:variants]),
            descriptions=tuple(_strings(entries[name], "descriptions", name)[:variants]),
            concepts=tuple(_concepts(entries[name], name)),
        )
        for name in expected
    }


def _templates_by_name(brief: CampaignBrief, variants: int) -> dict[str, RawAdSetCopy]:
    """The deterministic template output, keyed by ad set name."""
    return {raw.ad_set_name: raw for raw in build_raw(brief, count=variants)}


def _ad_set_creative(
    raw: RawAdSetCopy,
    limits: MetaCopyLimits,
    policy: Policy,
    variants: int,
    concepts: list[ConceptBrief],
) -> tuple[AdSetCreative, list[str]]:
    """Enforce the limits on one ad set's raw copy and build the validated model.

    Returns the model plus the warnings it earned: one per truncated variant, and one when
    fewer than ``variants`` distinct strings survived.
    """
    warnings: list[str] = []
    built: dict[str, list[CopyVariant]] = {}

    for attribute, field in _COPY_FIELDS:
        limit = limits.limit_for(field)
        seen: set[str] = set()
        kept: list[CopyVariant] = []
        for text in getattr(raw, attribute):
            normalized = normalize(text)
            # ``enforce`` raises CopyLimitError here in reject mode, which is the point:
            # there is no quiet path for over-long copy.
            finished = enforce(text, limit, policy=policy, field=field)
            # ``normalized`` is already whitespace-normalized, so a shorter result can only
            # mean ``enforce`` truncated it.
            truncated = len(finished) < len(normalized)
            if truncated:
                warnings.append(
                    f"{raw.ad_set_name}: {field} copy was {len(normalized)} characters, "
                    f"truncated to the {limit}-character limit (now {len(finished)})."
                )
            if finished in seen:
                # Truncation or whitespace normalization can collapse two variants into one.
                warnings.append(
                    f"{raw.ad_set_name}: a {field} variant was a duplicate after truncation and "
                    "was dropped."
                )
                continue
            seen.add(finished)
            variant = CopyVariant(
                field=field,
                text=finished,
                truncated=truncated,
                original_length=len(normalized),
            )
            kept.append(variant)
        if len(kept) < variants:
            warnings.append(
                f"{raw.ad_set_name}: only {len(kept)} distinct {field} variant(s) survived the "
                f"{limit}-character limit; {variants} were requested."
            )
        built[attribute] = kept

    creative = AdSetCreative.model_validate(
        {
            "ad_set_name": raw.ad_set_name,
            "headlines": built["headlines"],
            "primary_texts": built["primary_texts"],
            "descriptions": built["descriptions"],
            "concepts": concepts,
        },
        context={"limits": limits},
    )
    return creative, warnings


def generate_creative(
    brief: CampaignBrief,
    *,
    llm: BriefLLM | None = None,
    variants: int = 3,
    policy: Policy = "truncate",
    limits: MetaCopyLimits = META_LIMITS,
) -> CreativeSet:
    """Generate one :class:`AdSetCreative` per brief ad set, from templates or ``llm``.

    ``variants`` is how many distinct strings to aim for per copy field; it must be between 1
    and ``limits.max_variants_per_field``. ``policy`` decides what happens to copy longer than
    its field's limit: ``"truncate"`` cuts it and records a warning, ``"reject"`` raises
    :class:`CopyLimitError`.

    Raises :class:`CreativeInputError` for an unusable brief or argument, and
    :class:`CopyLimitError` when ``policy="reject"`` meets over-long copy - from the templates
    or from the LLM, which is not a special case.
    """
    try:
        if isinstance(variants, bool) or not isinstance(variants, int):
            raise CreativeInputError(f"variants must be an integer, got {variants!r}")
        if not 1 <= variants <= limits.max_variants_per_field:
            raise CreativeInputError(
                f"variants must be between 1 and {limits.max_variants_per_field} "
                f"(Meta's per-ad limit), got {variants}"
            )
        if policy not in ("truncate", "reject"):
            raise CreativeInputError(f"unknown copy policy {policy!r}")

        warnings: list[str] = []
        ad_sets = brief.budget_split.ad_sets

        if llm is None:
            warnings.append(NO_LLM_CREATIVE_WARNING)
            raw_by_name = _templates_by_name(brief, variants)
            generated_by: Literal["templates", "llm"] = "templates"
        else:
            try:
                raw_by_name = _raw_from_llm(brief, llm, variants, limits)
                generated_by = "llm"
            except Exception as exc:  # noqa: BLE001 - any LLM/SDK failure must degrade, not crash
                # Covers transport errors, malformed JSON, a bad shape, a missing ad set and
                # validation failures on the parsed concepts. Note that an over-long *copy*
                # string is not caught here - it went back through ``enforce`` below - so the
                # policy still applies to LLM text exactly as it does to template text.
                raw_by_name = _templates_by_name(brief, variants)
                generated_by = "templates"
                # Only the failure warning, mirroring ``brief.generator._fallback``: a key
                # *was* set here, so claiming none was would be false.
                warnings.append(
                    f"LLM creative generation failed ({type(exc).__name__}: {exc}); fell back "
                    "to template-based creative."
                )

        concepts_by_name = {name: list(raw.concepts) for name, raw in raw_by_name.items()}

        creatives: list[AdSetCreative] = []
        for ad_set in ad_sets:
            raw = raw_by_name[ad_set.name]
            creative, ad_set_warnings = _ad_set_creative(
                raw, limits, policy, variants, concepts_by_name[ad_set.name]
            )
            creatives.append(creative)
            warnings.extend(ad_set_warnings)

        # ``model_validate`` with the context, not a constructor call: pydantic re-validates
        # the ad set models on the way in, and only the validation context carries the caller's
        # limits to that re-validation. Constructing directly would silently re-check every ad
        # set against the *default* limits and reject copy a looser custom limit allows.
        return CreativeSet.model_validate(
            {
                "brief_objective": brief.objective.value,
                "ad_sets": creatives,
                "generated_by": generated_by,
                "limits": limits,
                "warnings": warnings,
            },
            context={"limits": limits},
        )
    except ValidationError as exc:
        raise CreativeInputError(_readable(exc), errors=exc) from exc


def _readable(exc: ValidationError) -> str:
    """Readable summary of a pydantic ``ValidationError``."""
    parts: list[str] = []
    for error in exc.errors():
        location = ".".join(str(item) for item in error.get("loc", ())) or "<root>"
        parts.append(f"{location}: {error.get('msg', 'invalid value')}")
    return "invalid creative input; " + "; ".join(parts)
