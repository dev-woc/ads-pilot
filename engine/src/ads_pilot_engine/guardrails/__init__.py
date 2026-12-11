"""Guardrails: spend caps, kill-switch and append-only audit log."""

from .audit import AuditLog, format_human
from .caps import CheckResult, ProposedChange, check_caps
from .cli import build_parser, config_from_args
from .config import GuardrailConfig, load_config
from .errors import CapExceeded, GuardrailViolation, KillSwitchActive
from .executor import GuardedExecutor
from .killswitch import (
    assert_not_killed,
    clear_sources,
    guarded_execution_path,
    is_active,
    register_source,
)

__all__ = [
    "AuditLog",
    "CapExceeded",
    "CheckResult",
    "GuardedExecutor",
    "GuardrailConfig",
    "GuardrailViolation",
    "KillSwitchActive",
    "ProposedChange",
    "assert_not_killed",
    "build_parser",
    "check_caps",
    "clear_sources",
    "config_from_args",
    "format_human",
    "guarded_execution_path",
    "is_active",
    "load_config",
    "register_source",
]
