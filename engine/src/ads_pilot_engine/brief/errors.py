"""Campaign brief exceptions."""

from __future__ import annotations

from pydantic import ValidationError


class BriefError(Exception):
    """Base class for every campaign-brief failure."""


class BriefInputError(BriefError):
    """The brief input (or a generated model) failed validation."""

    def __init__(self, message: str, *, errors: ValidationError | None = None) -> None:
        super().__init__(message)
        self.errors = errors


class SplitError(BriefError):
    """The weekly budget cannot fund even one ad set at the minimum."""


class LLMUnavailableError(BriefError):
    """A provider key is set but the optional LLM SDK extra is not installed."""
