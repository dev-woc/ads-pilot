"""Guardrail configuration. All money is Decimal, never float."""

from __future__ import annotations

import json
import tomllib
from decimal import Decimal
from pathlib import Path

from pydantic import BaseModel, ConfigDict, Field


class GuardrailConfig(BaseModel):
    model_config = ConfigDict(frozen=True)

    daily_cap: Decimal = Field(gt=0)
    total_cap: Decimal = Field(gt=0)
    kill_switch: bool = False
    audit_log_path: Path

    @classmethod
    def mock_default(cls, audit_log_path: Path) -> GuardrailConfig:
        """Mock-account defaults from PRD section 4."""
        return cls(
            daily_cap=Decimal("50"),
            total_cap=Decimal("1000"),
            audit_log_path=audit_log_path,
        )


def load_config(path: str | Path) -> GuardrailConfig:
    """Load a config from a ``.json`` or ``.toml`` file."""
    p = Path(path)
    if p.suffix.lower() == ".toml":
        with p.open("rb") as fh:
            data = tomllib.load(fh)
    elif p.suffix.lower() == ".json":
        # parse_float=Decimal keeps money exact.
        data = json.loads(p.read_text(encoding="utf-8"), parse_float=Decimal)
    else:
        raise ValueError(f"unsupported config format: {p.suffix!r} (use .json or .toml)")
    if isinstance(data.get("guardrails"), dict):
        data = data["guardrails"]
    return GuardrailConfig.model_validate(data)
