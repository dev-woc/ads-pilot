"""Minimal CLI hook for the kill-switch flag."""

from __future__ import annotations

import argparse
from collections.abc import Sequence
from pathlib import Path

from .config import GuardrailConfig, load_config


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="ads-pilot")
    parser.add_argument("--config", type=Path, help="guardrail config (.json or .toml)")
    parser.add_argument(
        "--audit-log", type=Path, default=Path("audit.jsonl"), help="used without --config"
    )
    parser.add_argument("--kill-switch", action="store_true", help="halt all automated changes")
    return parser


def config_from_args(argv: Sequence[str] | None = None) -> GuardrailConfig:
    args = build_parser().parse_args(argv)
    config = (
        load_config(args.config) if args.config else GuardrailConfig.mock_default(args.audit_log)
    )
    if args.kill_switch:
        config = config.model_copy(update={"kill_switch": True})
    return config
