"""Kill-switch: re-read on every call, never cached."""

from __future__ import annotations

import functools
import os
from collections.abc import Callable
from typing import Any, TypeVar

from .config import GuardrailConfig
from .errors import KillSwitchActive

ENV_VAR = "ADS_PILOT_KILL_SWITCH"

F = TypeVar("F", bound=Callable[..., Any])


_sources: list[Callable[[], bool]] = []


def register_source(fn: Callable[[], bool]) -> None:
    """Register an extra kill-switch source, evaluated on every ``is_active`` call."""
    _sources.append(fn)


def clear_sources() -> None:
    _sources.clear()


def is_active(config: GuardrailConfig) -> bool:
    if config.kill_switch:
        return True
    if os.environ.get(ENV_VAR, "").strip().lower() in ("1", "true"):
        return True
    return any(source() for source in list(_sources))


def assert_not_killed(config: GuardrailConfig) -> None:
    if is_active(config):
        raise KillSwitchActive("kill-switch is active; automated changes are halted")


def guarded_execution_path(func: F) -> F:
    """Run ``assert_not_killed(self.config)`` before the method body.

    If the instance defines ``_on_kill_switch_block(*args, **kwargs)`` it is
    called first (used to write the audit entry) before the error propagates.
    """

    @functools.wraps(func)
    def wrapper(self: Any, *args: Any, **kwargs: Any) -> Any:
        try:
            assert_not_killed(self.config)
        except KillSwitchActive:
            hook = getattr(self, "_on_kill_switch_block", None)
            if hook is not None:
                hook(*args, **kwargs)
            raise
        return func(self, *args, **kwargs)

    return wrapper  # type: ignore[return-value]
