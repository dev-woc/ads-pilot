"""Optimizer configuration: per-campaign targets and tunables. Money/ratios are Decimal."""

from __future__ import annotations

import json
import tomllib
from decimal import Decimal
from pathlib import Path

from pydantic import BaseModel, ConfigDict, Field


class CampaignTargets(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    roas_target: Decimal = Field(ge=0)
    cpa_ceiling: Decimal = Field(gt=0)


class OptimizerConfig(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    account_id: str
    targets: dict[str, CampaignTargets]
    # Fraction of below-target budget moved to winners when nothing was freed by CPA rules.
    shift_fraction: Decimal = Field(default=Decimal("0.10"), gt=0, le=1)
    # Multiplier applied to the budget of a campaign that breaches its CPA ceiling.
    throttle_factor: Decimal = Field(default=Decimal("0.5"), ge=0, lt=1)
    # CPA above ceiling * this multiple pauses (budget 0) instead of throttling.
    pause_cpa_multiple: Decimal = Field(default=Decimal("1.5"), gt=1)
    # Floor (in cents) for throttled / shifted-from budgets; pauses go to 0.
    min_budget_cents: int = Field(default=100, ge=0)


def load_optimizer_config(path: str | Path) -> OptimizerConfig:
    """Load from ``.json`` or ``.toml``; JSON floats are parsed as Decimal."""
    p = Path(path)
    if p.suffix.lower() == ".toml":
        with p.open("rb") as fh:
            data = tomllib.load(fh)
    elif p.suffix.lower() == ".json":
        data = json.loads(p.read_text(encoding="utf-8"), parse_float=Decimal)
    else:
        raise ValueError(f"unsupported config format: {p.suffix!r} (use .json or .toml)")
    if isinstance(data.get("optimizer"), dict):
        data = data["optimizer"]
    data = {k: v for k, v in data.items() if not k.startswith("_")}
    return OptimizerConfig.model_validate(data)
