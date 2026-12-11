"""Campaign model for the mock Meta adapter.

Field names follow the Meta Marketing API ad-campaign-group reference
(https://developers.facebook.com/docs/marketing-api/reference/ad-campaign-group).
ASSUMPTION: ``daily_budget`` is in currency minor units (cents for USD); the docs do not
state this for ``daily_budget``. ``spend``, ``roas`` and ``cpa`` are precomputed plain fields,
not the real insights payload shapes (those could not be verified).
"""

from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class Campaign(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    id: str = Field(pattern=r"^\d+$")
    name: str
    status: Literal["ACTIVE", "PAUSED", "DELETED", "ARCHIVED"]
    objective: str
    currency: str = "USD"
    daily_budget: int = Field(ge=0)
    spend: Decimal = Field(ge=0)
    roas: Decimal | None = Field(default=None, ge=0)
    cpa: Decimal | None = Field(default=None, ge=0)
