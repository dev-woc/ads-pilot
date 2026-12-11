"""Configuration for the real Meta adapter. The flag is OFF by default.

The ``[meta]`` table lives in the same ``.json``/``.toml`` file as ``[guardrails]``.
"""

from __future__ import annotations

import json
import tomllib
from datetime import date
from decimal import Decimal
from pathlib import Path

from pydantic import BaseModel, ConfigDict, Field, model_validator


class MetaConfigError(Exception):
    """The live-adapter configuration is incomplete or inconsistent."""


class MetaLiveConfig(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    enabled: bool = False
    ad_account_id: str | None = Field(default=None, pattern=r"^act_\d+$")
    confirmed_daily_cap: Decimal | None = None
    confirmed_total_cap: Decimal | None = None
    caps_confirmed_by: str | None = None
    caps_confirmed_at: date | None = None
    api_version: str = "v25.0"
    cpa_action_type: str = "purchase"
    request_timeout_s: float = 30

    @model_validator(mode="after")
    def _check_enable_preconditions(self) -> MetaLiveConfig:
        if not self.enabled:
            return self
        missing: list[str] = []
        if not self.ad_account_id:
            missing.append("ad_account_id")
        for name in ("confirmed_daily_cap", "confirmed_total_cap"):
            value = getattr(self, name)
            if value is None or value <= 0:
                missing.append(f"{name} (> 0)")
        if not self.caps_confirmed_by:
            missing.append("caps_confirmed_by")
        if self.caps_confirmed_at is None:
            missing.append("caps_confirmed_at")
        if missing:
            raise MetaConfigError("meta.enabled=true requires: " + ", ".join(missing))
        return self


def load_meta_config(path: str | Path | None) -> MetaLiveConfig:
    """Read the ``[meta]`` table; a missing path or table yields the disabled default."""
    if path is None:
        return MetaLiveConfig()
    p = Path(path)
    if p.suffix.lower() == ".toml":
        with p.open("rb") as fh:
            data = tomllib.load(fh)
    elif p.suffix.lower() == ".json":
        data = json.loads(p.read_text(encoding="utf-8"), parse_float=Decimal)
    else:
        raise ValueError(f"unsupported config format: {p.suffix!r} (use .json or .toml)")
    table = data.get("meta")
    if not isinstance(table, dict):
        return MetaLiveConfig()
    return MetaLiveConfig.model_validate(table)
