"""``python -m ads_pilot_engine.store sync [--audit-log PATH]``."""

from __future__ import annotations

import argparse
import os
import sys
from collections.abc import Sequence
from pathlib import Path

from ..adapters.mock_meta import MockMetaAdapter
from ..guardrails import AuditLog
from .neon import apply_schema, default_connect, sync_audit, sync_campaigns


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="ads_pilot_engine.store")
    sub = parser.add_subparsers(dest="command", required=True)
    sync = sub.add_parser("sync", help="apply schema, upsert campaigns, import audit entries")
    sync.add_argument("--audit-log", type=Path, default=Path("audit.jsonl"))
    args = parser.parse_args(argv)

    url = os.environ.get("DATABASE_URL")
    if not url:
        print("DATABASE_URL is not set", file=sys.stderr)
        return 2
    conn = default_connect(url)
    try:
        apply_schema(conn)
        n_c = sync_campaigns(conn, MockMetaAdapter().get_campaigns())
        n_a = sync_audit(conn, AuditLog(args.audit_log).entries())
    finally:
        conn.close()
    print(f"synced {n_c} campaigns, {n_a} audit entries")
    return 0


if __name__ == "__main__":
    sys.exit(main())
