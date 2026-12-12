"""Pydantic models for generated ad creative.

Everything here is **text only**: a :class:`ConceptBrief` describes a visual direction in
words and carries no asset URL, no image bytes and no upload handle, so nothing in this
package touches an ads API or a media store.

Copy that a caller builds by hand is checked against the same limits the generator enforces:
an :class:`AdSetCreative` whose ``headline`` text runs past
:attr:`~ads_pilot_engine.creative.limits.META_LIMITS.headline` fails validation rather than
being stored. The generator passes its own (possibly tighter or looser) limits down through
the pydantic validation ``context`` so a custom :class:`MetaCopyLimits` is the one applied;
without that context the defaults apply.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationInfo, model_validator

from .limits import META_LIMITS, MetaCopyLimits

__all__ = ["AdSetCreative", "ConceptBrief", "CopyField", "CopyVariant", "CreativeSet"]

CopyField = Literal["primary_text", "headline", "description"]

#: ``(model attribute, copy field)`` for each per-field variant list, in warning order.
FIELD_LISTS: tuple[tuple[str, CopyField], ...] = (
    ("headlines", "headline"),
    ("primary_texts", "primary_text"),
    ("descriptions", "description"),
)


class _CreativeModel(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")


def _limits_from(info: ValidationInfo) -> MetaCopyLimits:
    """Limits to validate against: the generator's ``context={"limits": ...}`` or the defaults."""
    context = info.context
    limits = context.get("limits") if isinstance(context, dict) else None
    return limits if isinstance(limits, MetaCopyLimits) else META_LIMITS


class CopyVariant(_CreativeModel):
    """One ad copy string for one field, with the record of whether it was cut to fit."""

    field: CopyField
    text: str = Field(min_length=1)
    truncated: bool = False
    original_length: int = Field(default=0, ge=0)

    @model_validator(mode="before")
    @classmethod
    def _default_original_length(cls, data: Any) -> Any:
        # A hand-built variant that does not state the pre-truncation length is assumed to be
        # un-truncated, so its length *is* the original. Done in a "before" validator because
        # an "after" validator cannot replace the instance when called through ``__init__``.
        if isinstance(data, Mapping) and data.get("original_length") is None:
            text = data.get("text")
            if isinstance(text, str):
                return {**data, "original_length": len(text)}
        return data


class ConceptBrief(_CreativeModel):
    """A text-only description of one creative concept. No asset URL, no bytes."""

    format: Literal["image", "video"]
    title: str = Field(min_length=1)
    visual_direction: str = Field(min_length=1)
    composition: str = Field(min_length=1)
    on_screen_text: str | None = None
    duration_seconds: int | None = None
    rationale: str = Field(min_length=1)

    @model_validator(mode="after")
    def _check_duration(self) -> ConceptBrief:
        if self.format == "video" and self.duration_seconds is None:
            raise ValueError("duration_seconds is required for a video concept")
        if self.format == "image" and self.duration_seconds is not None:
            raise ValueError(
                f"duration_seconds must be None for an image concept, got {self.duration_seconds}"
            )
        return self


class AdSetCreative(_CreativeModel):
    """The copy and concepts for a single ad set.

    Validators enforce the field/variant pairing (a ``headlines`` list holds only headline
    variants), the per-field variant cap, and the per-field copy length - so a model built by
    hand that breaks the rules fails here even though it never went through the generator.
    """

    ad_set_name: str = Field(min_length=1)
    headlines: list[CopyVariant] = Field(min_length=1)
    primary_texts: list[CopyVariant] = Field(min_length=1)
    descriptions: list[CopyVariant] = Field(min_length=1)
    concepts: list[ConceptBrief] = Field(min_length=1)

    @model_validator(mode="after")
    def _check_variants(self, info: ValidationInfo) -> AdSetCreative:
        limits = _limits_from(info)
        for attribute, field in FIELD_LISTS:
            variants = getattr(self, attribute)
            if len(variants) > limits.max_variants_per_field:
                raise ValueError(
                    f"{attribute} holds {len(variants)} variants, over the "
                    f"{limits.max_variants_per_field} Meta allows per ad"
                )
            limit = limits.limit_for(field)
            for variant in variants:
                if variant.field != field:
                    raise ValueError(
                        f"{attribute} may only hold {field} variants, got {variant.field}"
                    )
                if len(variant.text) > limit:
                    raise ValueError(
                        f"{field} copy is {len(variant.text)} characters, over the "
                        f"{limit}-character recommended limit"
                    )
        return self


class CreativeSet(_CreativeModel):
    """Every ad set's creative for one brief, plus how it was made and what to review."""

    brief_objective: str = Field(min_length=1)
    ad_sets: list[AdSetCreative] = Field(min_length=1)
    generated_by: Literal["templates", "llm"]
    limits: MetaCopyLimits = META_LIMITS
    warnings: list[str] = Field(default_factory=list)
