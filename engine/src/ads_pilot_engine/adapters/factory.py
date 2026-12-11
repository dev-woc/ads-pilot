"""Choose the campaign adapter: mock unless the live flag is on and fully confirmed."""

from __future__ import annotations

import os
from collections.abc import Mapping

from ..guardrails.config import GuardrailConfig
from .meta_config import MetaConfigError, MetaLiveConfig
from .meta_live import MetaLiveAdapter
from .mock_meta import MockMetaAdapter


def build_adapter(
    meta: MetaLiveConfig,
    guardrails: GuardrailConfig,
    env: Mapping[str, str] = os.environ,
) -> MockMetaAdapter | MetaLiveAdapter:
    if not meta.enabled:
        return MockMetaAdapter()
    if (
        guardrails.daily_cap != meta.confirmed_daily_cap
        or guardrails.total_cap != meta.confirmed_total_cap
    ):
        raise MetaConfigError("caps not confirmed")
    token = env.get("META_ACCESS_TOKEN", "")
    if not token:
        raise MetaConfigError("META_ACCESS_TOKEN environment variable is not set")
    return MetaLiveAdapter(meta, token)
