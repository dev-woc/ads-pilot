"""Creative-generation exceptions."""

from __future__ import annotations

from pydantic import ValidationError


class CreativeError(Exception):
    """Base class for every creative-generation failure."""


class CopyValidationError(CreativeError):
    """Copy text is blank, or a limit/policy argument is unusable."""


class CopyLimitError(CopyValidationError):
    """Copy is longer than the recommended limit for its field and the policy is ``reject``.

    Carries the offending ``field``, the ``limit`` that was exceeded and the ``length`` of
    the offending text so a caller can render its own message without parsing this one.
    """

    def __init__(
        self,
        message: str | None = None,
        *,
        field: str,
        limit: int,
        length: int,
    ) -> None:
        if message is None:
            message = (
                f"{field} copy is {length} characters, over the {limit}-character recommended "
                "limit for Meta placements"
            )
        super().__init__(message)
        self.field = field
        self.limit = limit
        self.length = length


class CreativeInputError(CreativeError):
    """The creative-generation arguments failed validation."""

    def __init__(self, message: str, *, errors: ValidationError | None = None) -> None:
        super().__init__(message)
        self.errors = errors
