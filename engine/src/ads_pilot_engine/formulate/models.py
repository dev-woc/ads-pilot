"""The combined formulation model: one campaign brief plus its ad creative.

This is the single object the export pipeline (PRD section 3, "Export") is built around: it
carries both generator outputs and one merged warning list, so a JSON or Markdown export shows
the whole draft - what the campaign is and what the ads will say - in one place.

Nothing here calls an ads API or moves budget. A :class:`CampaignFormulation` is a draft for a
human to review and enter into Ads Manager by hand.
"""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field

from ..brief.models import CampaignBrief
from ..creative.models import CreativeSet

__all__ = ["CampaignFormulation"]


class CampaignFormulation(BaseModel):
    """A campaign brief and its ad creative, with one merged warning list.

    ``warnings`` is the brief's warnings followed by the creative's, exact duplicates removed
    and order preserved (see :func:`ads_pilot_engine.formulate.pipeline.formulate`); it is the
    list a reviewer should read first, because it mixes "review this" notes from both
    generators.
    """

    model_config = ConfigDict(frozen=True, extra="forbid")

    brief: CampaignBrief
    creative: CreativeSet
    warnings: list[str] = Field(default_factory=list)
