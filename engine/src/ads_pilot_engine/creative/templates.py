"""Deterministic template-based ad copy and concept generation. No I/O, no network, no LLM.

Every copy string here is **raw**: it is built from the brief and returned as-is, over-long or
not. Length enforcement happens once, in :mod:`ads_pilot_engine.creative.generator`, so the
limits and the ``truncate`` / ``reject`` policy live in exactly one place. Concepts carry no
copy limit, so they are built as validated :class:`~ads_pilot_engine.creative.models.ConceptBrief`
models directly: they are text descriptions only, with no asset URL and no bytes.

The result is a starting draft for a human to edit, not publishable copy: the template knows
the offer, the audience and the service area, and nothing about what makes this daycare
different from the one down the road.
"""

from __future__ import annotations

from dataclasses import dataclass

from ..brief.models import AdSet, CampaignBrief
from .models import ConceptBrief

__all__ = ["RawAdSetCopy", "build_raw"]

#: Copy templates per field. ``{offer}``, ``{customer}``, ``{center}``, ``{distance}``,
#: ``{interest}`` and ``{ad_set}`` are filled from the brief.
HEADLINE_TEMPLATES: tuple[str, ...] = (
    "{offer} in {center}",
    "{offer} - {distance} from {center}",
    "Now enrolling: {offer}",
    "{offer} for {customer}",
    "{center} families: {offer}",
    "Tour {center} this week",
)

PRIMARY_TEXT_TEMPLATES: tuple[str, ...] = (
    "Looking for {offer} near {center}? We are {distance} away and taking enrollment "
    "inquiries now.",
    "{customer} in {center}: tour our {offer} program, meet the team and see the rooms "
    "before you decide.",
    "Choosing {offer} is a big decision. Book a visit at our {center} location and ask us "
    "anything about ratios, meals and daily reports.",
    "We keep {offer} simple: one short tour, clear pricing and no pressure to enroll on the "
    "spot. {center} families welcome.",
    "{ad_set} families asked us about {offer} - here is the short answer, plus a tour slot "
    "that fits a work week.",
    "{interest} matter to you? Our {offer} program is built around that, {distance} from {center}.",
)

DESCRIPTION_TEMPLATES: tuple[str, ...] = (
    "Enrollment open",
    "Book a tour today",
    "Limited spots",
    "See the rooms",
    "Ask about pricing",
    "Weekday visits",
)

#: ``(title, visual_direction, composition, on_screen_text)`` per image concept.
IMAGE_TEMPLATES: tuple[tuple[str, str, str, str], ...] = (
    (
        "Bright classroom, real children",
        "Photograph a morning circle time in the main room: children seated on the rug, a "
        "teacher kneeling at eye level, natural light from the window behind them.",
        "Wide 4:5 frame; children in the lower two thirds, the teacher off-centre right, and a "
        "clear band across the top third for the headline.",
        "Enrolling now",
    ),
    (
        "The hand-off at the door",
        "Photograph a parent handing a child to a teacher at the entrance: the parent's face "
        "stays out of frame, the child and teacher are clearly visible and at ease.",
        "Vertical 9:16 frame; the doorway on the left third, warm daylight, and the on-screen "
        "text kept in the top fifth where the news feed crop cannot reach it.",
        "Care you can visit",
    ),
    (
        "What the day actually looks like",
        "A three-up grid shot in one morning: snack time, outdoor play, and the nap room with "
        "cots made up. Same day, same light, so the grid reads as a single morning.",
        "Square 1:1 frame split into three equal columns with a thin white gutter; one short "
        "caption under each column and the headline beneath the grid.",
        "A day at {center}",
    ),
    (
        "Walk the route to us",
        "A simple illustrated map from the nearest main road to the centre door, drawn in two "
        "colours on a plain background - no photographs.",
        "Square 1:1 frame; the map fills the lower three quarters and the headline sits on a "
        "plain band across the top.",
        "{distance} from {center}",
    ),
)

#: ``(title, visual_direction, composition, on_screen_text, duration_seconds)`` per video concept.
VIDEO_TEMPLATES: tuple[tuple[str, str, str, str, int], ...] = (
    (
        "A morning in 15 seconds",
        "Handheld phone footage of drop-off, circle time and outdoor play, cut in the order the "
        "day actually happens. Room audio throughout, no music bed.",
        "Vertical 9:16; one shot per beat, cut on movement, with the offer held on screen for "
        "the last three seconds over a still frame.",
        "Enrolling now - {center}",
        15,
    ),
    (
        "Tour, without leaving the sofa",
        "A continuous walk-through of the entrance, the main room, the kitchen and the outdoor "
        "space, filmed in one take by a teacher talking to camera.",
        "Vertical 9:16; room names appear as lower-third captions and the call to action stays "
        "pinned above the caption bar for the whole run.",
        "Book a tour",
        30,
    ),
    (
        "Parents ask, we answer",
        "Three quick talking-head answers to the questions parents actually ask - ratios, "
        "illness policy and what a first week looks like - with a different staff member for "
        "each one.",
        "Vertical 9:16; the question fills the frame as a title card, the answer plays to "
        "camera, and the card returns at the end with the booking line.",
        "Ask us anything",
        20,
    ),
)


@dataclass(frozen=True)
class RawAdSetCopy:
    """Raw, unenforced copy plus finished concepts for one ad set."""

    ad_set_name: str
    headlines: tuple[str, ...]
    primary_texts: tuple[str, ...]
    descriptions: tuple[str, ...]
    concepts: tuple[ConceptBrief, ...]


def _distance(brief: CampaignBrief) -> str:
    geo = brief.input.geo
    unit = "mile" if geo.distance_unit == "mile" else "km"
    radius = geo.radius
    # ``10.00`` reads badly in ad copy; drop a trailing ``.00`` without touching real decimals.
    if radius == radius.to_integral_value():
        radius_text = str(int(radius))
    else:
        radius_text = str(radius)
    return f"{radius_text} {unit}{'' if radius_text == '1' else 's'}"


def _interest(ad_set: AdSet) -> str:
    interests = [interest.strip() for interest in ad_set.audience.interests if interest.strip()]
    if not interests:
        return "your child's first years"
    return ", ".join(interests[:2])


def _fill(template: str, ad_set: AdSet, brief: CampaignBrief) -> str:
    return template.format(
        offer=brief.input.product_offer,
        customer=brief.input.target_customer,
        center=brief.input.geo.center_label,
        distance=_distance(brief),
        interest=_interest(ad_set),
        ad_set=ad_set.name.replace("-", " ").replace("_", " ").strip() or ad_set.name,
    )


def _variants(
    templates: tuple[str, ...], ad_set: AdSet, brief: CampaignBrief, count: int
) -> list[str]:
    """``count`` distinct rendered templates, varying the copy when the pool runs short.

    The pool is wider than the default three, so the numbered fallback below only appears when
    a caller asks for four or five variants.
    """
    distinct = list(dict.fromkeys(_fill(template, ad_set, brief) for template in templates))
    out: list[str] = []
    round_number = 1
    while len(out) < count:
        added = False
        for text in distinct:
            if len(out) >= count:
                break
            candidate = text if round_number == 1 else f"{text} ({round_number})"
            if candidate not in out:
                out.append(candidate)
                added = True
        if not added:  # pragma: no cover - defensive: the pool always survives one round
            break
        round_number += 1
    return out


def _concepts(ad_set: AdSet, brief: CampaignBrief) -> list[ConceptBrief]:
    """One concept per image template, plus the first video template - both formats, always."""
    concepts = [
        ConceptBrief(
            format="image",
            title=_fill(title, ad_set, brief),
            visual_direction=_fill(direction, ad_set, brief),
            composition=_fill(composition, ad_set, brief),
            on_screen_text=_fill(on_screen, ad_set, brief),
            duration_seconds=None,
            rationale=(
                f"A still frame for {ad_set.name}: cheap to reshoot, legible at feed size, and "
                "the top third is kept clear so nothing important is cropped."
            ),
        )
        for title, direction, composition, on_screen in IMAGE_TEMPLATES
    ]
    concepts += [
        ConceptBrief(
            format="video",
            title=_fill(title, ad_set, brief),
            visual_direction=_fill(direction, ad_set, brief),
            composition=_fill(composition, ad_set, brief),
            on_screen_text=_fill(on_screen, ad_set, brief),
            duration_seconds=duration,
            rationale=(
                f"A {duration}-second vertical cut for {ad_set.name}: short enough to hold "
                "attention past the first three seconds, and it shows the rooms parents are "
                "actually deciding about."
            ),
        )
        for title, direction, composition, on_screen, duration in VIDEO_TEMPLATES
    ]
    return concepts


def build_raw(brief: CampaignBrief, count: int = 3) -> list[RawAdSetCopy]:
    """Raw copy and concepts for every ad set in ``brief``, in the brief's ad-set order.

    Deterministic: the same brief and ``count`` always produce the same list.
    """
    return [
        RawAdSetCopy(
            ad_set_name=ad_set.name,
            headlines=tuple(_variants(HEADLINE_TEMPLATES, ad_set, brief, count)),
            primary_texts=tuple(_variants(PRIMARY_TEXT_TEMPLATES, ad_set, brief, count)),
            descriptions=tuple(_variants(DESCRIPTION_TEMPLATES, ad_set, brief, count)),
            concepts=tuple(_concepts(ad_set, brief)),
        )
        for ad_set in brief.budget_split.ad_sets
    ]
