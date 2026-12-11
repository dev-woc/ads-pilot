"""Guardrail exceptions."""


class GuardrailViolation(Exception):
    """Base class for every guardrail rejection."""


class CapExceeded(GuardrailViolation):
    """A proposed change breaches the daily or total spend cap."""


class KillSwitchActive(GuardrailViolation):
    """The kill-switch is engaged; no automated change may be applied."""
