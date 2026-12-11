"""``python -m ads_pilot_engine.optimizer``.

Runs the mock adapter unless `[meta] enabled` is on and fully confirmed.
"""

from __future__ import annotations

import os
import sys
from collections.abc import Sequence
from importlib import resources
from pathlib import Path

from ..adapters import build_adapter, load_meta_config
from ..guardrails import (
    AuditLog,
    build_parser,
    clear_sources,
    config_from_args,
    format_human,
    register_source,
)
from .config import load_optimizer_config
from .engine import CampaignAdapter, run_optimization


def main(argv: Sequence[str] | None = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    parser = build_parser()
    parser.add_argument("--targets", type=Path, help="optimizer targets (.json or .toml)")
    args = parser.parse_args(argv)
    guardrails = config_from_args(_strip_targets(argv))
    targets = args.targets
    if targets is None:
        targets = Path(
            str(
                resources.files("ads_pilot_engine.optimizer").joinpath(
                    "fixtures", "optimizer_targets.json"
                )
            )
        )
    adapter = build_adapter(load_meta_config(args.config), guardrails)
    database_url = os.environ.get("DATABASE_URL")
    try:
        if database_url:
            from ..store.neon import NeonKillSwitchSource

            register_source(NeonKillSwitchSource(database_url))
        result = run_optimization(
            adapter,
            load_optimizer_config(targets),
            guardrails,
            AuditLog(guardrails.audit_log_path),
        )
        if database_url:
            _sync_to_neon(database_url, adapter, result.audit_entries)
    finally:
        clear_sources()
    for entry in result.audit_entries:
        print(format_human(entry))
    for cid, reason in result.skipped.items():
        print(f"skipped {cid}: {reason}")
    for change_id, err in result.errors.items():
        print(f"error {change_id}: {err}")
    return 1 if result.halted or result.errors else 0


def _sync_to_neon(
    database_url: str, adapter: CampaignAdapter, audit_entries: list[dict[str, str]]
) -> None:
    from ..store.neon import apply_schema, default_connect, sync_audit, sync_campaigns

    conn = default_connect(database_url)
    try:
        apply_schema(conn)
        sync_campaigns(conn, adapter.get_campaigns())
        sync_audit(conn, audit_entries)
    finally:
        conn.close()


def _strip_targets(argv: Sequence[str]) -> list[str]:
    out: list[str] = []
    it = iter(argv)
    for a in it:
        if a == "--targets":
            next(it, None)
        elif not a.startswith("--targets="):
            out.append(a)
    return out


if __name__ == "__main__":
    sys.exit(main())
