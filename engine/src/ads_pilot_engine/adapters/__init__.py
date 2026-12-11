"""Adapters for external ad platforms (mock only for now)."""

from .mock_meta import CampaignNotFoundError, FixtureError, MockMetaAdapter
from .models import Campaign

__all__ = ["Campaign", "CampaignNotFoundError", "FixtureError", "MockMetaAdapter"]
