"""Append-only audit log (JSON Lines, fixed key order)."""

from __future__ import annotations

import json
import os
import uuid
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

RESULTS = ("PASS", "FAIL", "BLOCKED_KILL_SWITCH")


def _fmt_value(v: Any) -> str:
    return format(v, "f") if isinstance(v, Decimal) else str(v)


class AuditLog:
    def __init__(self, path: str | Path) -> None:
        self.path = Path(path)

    def append(
        self,
        *,
        account_id: str,
        campaign_id: str,
        field: str,
        old_value: Decimal,
        new_value: Decimal,
        rule: str,
        result: str,
        reason: str,
        change_id: str | None = None,
    ) -> dict[str, str]:
        if result not in RESULTS:
            raise ValueError(f"invalid audit result {result!r}")
        entry = {
            "timestamp": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "account_id": account_id,
            "campaign_id": campaign_id,
            "field": field,
            "old_value": _fmt_value(old_value),
            "new_value": _fmt_value(new_value),
            "rule": rule,
            "result": result,
            "reason": reason,
            "change_id": change_id or str(uuid.uuid4()),
        }
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.path.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(entry) + "\n")
            fh.flush()
            os.fsync(fh.fileno())
        return entry

    def entries(self) -> list[dict[str, str]]:
        if not self.path.exists():
            return []
        with self.path.open(encoding="utf-8") as fh:
            return [json.loads(line) for line in fh if line.strip()]


def format_human(entry: dict[str, str]) -> str:
    return (
        f"{entry['timestamp']} {entry['account_id']}/{entry['campaign_id']} {entry['field']} "
        f"{entry['old_value']} -> {entry['new_value']} rule={entry['rule']} "
        f"{entry['result']} ({entry['reason']})"
    )
