"""Guarded execution: kill-switch, cap checks and audit around an injected applier."""

from __future__ import annotations

from collections.abc import Callable, Iterable

from .audit import AuditLog
from .caps import ProposedChange, check_caps
from .config import GuardrailConfig
from .errors import CapExceeded, KillSwitchActive
from .killswitch import assert_not_killed, guarded_execution_path

Applier = Callable[[ProposedChange], None]


class GuardedExecutor:
    def __init__(self, config: GuardrailConfig, audit_log: AuditLog, applier: Applier) -> None:
        self.config = config
        self.audit_log = audit_log
        self.applier = applier
        self._seen: dict[str, ProposedChange] = {}

    def _log(self, change: ProposedChange, result: str, reason: str) -> None:
        self.audit_log.append(
            account_id=change.account_id,
            campaign_id=change.campaign_id,
            field=change.field,
            old_value=change.old_value,
            new_value=change.new_value,
            rule=change.rule,
            result=result,
            reason=reason,
            change_id=change.change_id,
        )

    def _log_blocked(self, change: ProposedChange) -> None:
        self._seen[change.change_id] = change
        self._log(change, "BLOCKED_KILL_SWITCH", "kill-switch active")

    def _on_kill_switch_block(self, arg: ProposedChange | str | Iterable[ProposedChange]) -> None:
        """Audit hook invoked by ``guarded_execution_path`` when blocked."""
        if isinstance(arg, ProposedChange):
            self._log_blocked(arg)
        elif isinstance(arg, str):
            if arg in self._seen:
                self._log_blocked(self._seen[arg])
        else:
            for change in arg:
                self._log_blocked(change)

    def _run(self, change: ProposedChange) -> None:
        self._seen[change.change_id] = change
        try:
            assert_not_killed(self.config)
        except KillSwitchActive:
            self._log_blocked(change)
            raise
        result = check_caps(change, self.config)
        if not result.passed:
            self._log(change, "FAIL", result.reason)
            raise CapExceeded(result.reason)
        # Re-check immediately before applying (time-of-check/time-of-use).
        try:
            assert_not_killed(self.config)
        except KillSwitchActive:
            self._log_blocked(change)
            raise
        try:
            self.applier(change)
        except Exception as exc:
            self._log(change, "FAIL", f"applier error: {exc!r}")
            raise
        self._log(change, "PASS", result.reason)

    @guarded_execution_path
    def apply(self, change: ProposedChange) -> None:
        self._run(change)

    @guarded_execution_path
    def apply_batch(self, changes: Iterable[ProposedChange]) -> list[str]:
        """Apply in order; returns applied change_ids.

        Cap violations are audited and skipped; the kill-switch halts the batch.
        """
        items = list(changes)
        applied: list[str] = []
        for i, change in enumerate(items):
            try:
                self._run(change)
            except CapExceeded:
                continue
            except KillSwitchActive:
                for rest in items[i + 1 :]:
                    self._seen[rest.change_id] = rest
                    self._log_blocked(rest)
                raise
            applied.append(change.change_id)
        return applied

    @guarded_execution_path
    def retry(self, change_or_id: ProposedChange | str) -> None:
        if isinstance(change_or_id, str):
            try:
                change = self._seen[change_or_id]
            except KeyError:
                raise KeyError(f"unknown change_id {change_or_id!r}") from None
        else:
            change = change_or_id
        self._run(change)
