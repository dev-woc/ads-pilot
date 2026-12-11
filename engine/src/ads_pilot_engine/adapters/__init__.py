"""Adapters for external ad platforms (mock + gated live)."""

from .factory import build_adapter
from .meta_config import MetaConfigError, MetaLiveConfig, load_meta_config
from .meta_live import (
    MetaAdapterDisabled,
    MetaApiError,
    MetaLiveAdapter,
    Transport,
    UnsupportedCurrencyError,
)
from .mock_meta import CampaignNotFoundError, FixtureError, MockMetaAdapter
from .models import Campaign

__all__ = [
    "Campaign",
    "CampaignNotFoundError",
    "FixtureError",
    "MetaAdapterDisabled",
    "MetaApiError",
    "MetaConfigError",
    "MetaLiveAdapter",
    "MetaLiveConfig",
    "MockMetaAdapter",
    "Transport",
    "UnsupportedCurrencyError",
    "build_adapter",
    "load_meta_config",
]
