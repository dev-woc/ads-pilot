"""``python -m ads_pilot_engine.optimizer`` — run against the bundled mock adapter."""

from __future__ import annotations

import sys
from collections.abc import Sequence
from importlib import resources
from pathlib import Path

from ..adapters.mock_meta import MockMetaAdapter
from ..guardrails import AuditLog, build_parser, config_from_args, format_human
from .config import load_optimizer_config
from .engine import run_optimization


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
    result = run_optimization(
        MockMetaAdapter(),
        load_optimizer_config(targets),
        guardrails,
        AuditLog(guardrails.audit_log_path),
    )
    for entry in result.audit_entries:
        print(format_human(entry))
    for cid, reason in result.skipped.items():
        print(f"skipped {cid}: {reason}")
    for change_id, err in result.errors.items():
        print(f"error {change_id}: {err}")
    return 1 if result.halted or result.errors else 0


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
