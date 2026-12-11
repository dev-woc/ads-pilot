"""LLM provider seam for the brief generator.

The ``anthropic`` SDK is an **optional** extra (``pip install -e ".[llm]"``), imported
lazily inside :class:`AnthropicBriefLLM` so that ``ads_pilot_engine.brief`` imports fine
without it. Nothing here is a core dependency.
"""

from __future__ import annotations

import os
from collections.abc import Mapping
from typing import Protocol, runtime_checkable

from .errors import LLMUnavailableError

DEFAULT_MODEL = "claude-sonnet-5-5"
MODEL_ENV_VAR = "ADS_PILOT_LLM_MODEL"
API_KEY_ENV_VAR = "ANTHROPIC_API_KEY"


@runtime_checkable
class BriefLLM(Protocol):
    """Minimal JSON-completion seam. Implementations must return a JSON string."""

    def complete_json(self, system: str, user: str) -> str:  # pragma: no cover - protocol
        ...


class AnthropicBriefLLM:
    """Claude-backed :class:`BriefLLM`. Import of the SDK happens on construction."""

    def __init__(
        self,
        api_key: str,
        model: str = DEFAULT_MODEL,
        max_tokens: int = 2048,
        client: object | None = None,
    ) -> None:
        self.model = model
        self.max_tokens = max_tokens
        if client is not None:
            self._client = client
            return
        try:
            import anthropic  # noqa: PLC0415 - optional extra, imported lazily on purpose
        except ImportError as exc:
            raise LLMUnavailableError(
                "the 'anthropic' SDK is not installed; run `pip install -e \".[llm]\"` or "
                "generate with llm=None for a rule-based brief"
            ) from exc

        self._client = anthropic.Anthropic(api_key=api_key)

    def complete_json(self, system: str, user: str) -> str:
        message = self._client.messages.create(  # type: ignore[attr-defined]
            model=self.model,
            max_tokens=self.max_tokens,
            system=system,
            messages=[{"role": "user", "content": user}],
        )
        return "".join(
            block.text for block in message.content if getattr(block, "type", None) == "text"
        )


def select_llm(
    env: Mapping[str, str] | None = None,
    client: object | None = None,
) -> BriefLLM | None:
    """Return an :class:`AnthropicBriefLLM`, or ``None`` when no API key is set.

    ``env`` and ``client`` exist for tests; production callers use ``select_llm()``. The
    key is read from ``ANTHROPIC_API_KEY`` and never logged, printed or stored on the
    instance.
    """
    env = os.environ if env is None else env
    api_key = env.get(API_KEY_ENV_VAR)
    if not api_key:
        return None
    model = env.get(MODEL_ENV_VAR) or DEFAULT_MODEL
    return AnthropicBriefLLM(api_key=api_key, model=model, client=client)
