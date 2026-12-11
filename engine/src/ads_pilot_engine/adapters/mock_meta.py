"""MOCK — fixtures only, no network.

In-memory stand-in for the Meta Marketing API campaign endpoints, backed by a JSON fixture.
Data flow: fixture JSON -> MockMetaAdapter -> engine. Never writes back to the fixture.
"""

import json
from importlib import resources
from pathlib import Path

from pydantic import ValidationError

from .models import Campaign


class FixtureError(ValueError):
    """The fixture file is missing or malformed."""


class CampaignNotFoundError(KeyError):
    """No campaign with the given id."""


class MockMetaAdapter:
    """MOCK — fixtures only, no network. Serves and updates campaigns in memory."""

    def __init__(self, fixture_path: Path | None = None) -> None:
        try:
            if fixture_path is None:
                label = "meta_campaigns.json (bundled)"
                resource = resources.files("ads_pilot_engine.adapters").joinpath(
                    "fixtures", "meta_campaigns.json"
                )
                text = resource.read_text(encoding="utf-8")
            else:
                label = str(fixture_path)
                text = Path(fixture_path).read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError) as exc:
            raise FixtureError(f"cannot read fixture {label}: {exc}") from exc
        self._campaigns: dict[str, Campaign] = self._parse(text, label)

    @staticmethod
    def _parse(text: str, label: str) -> dict[str, Campaign]:
        try:
            data = json.loads(text)
        except json.JSONDecodeError as exc:
            raise FixtureError(f"invalid JSON in {label}: {exc}") from exc
        if not isinstance(data, dict) or "campaigns" not in data:
            raise FixtureError(f"{label}: missing 'campaigns' key")
        rows = data["campaigns"]
        if not isinstance(rows, list):
            raise FixtureError(f"{label}: 'campaigns' must be a list")
        campaigns: dict[str, Campaign] = {}
        for index, row in enumerate(rows):
            try:
                campaign = Campaign.model_validate(row)
            except ValidationError as exc:
                raise FixtureError(f"{label}: campaigns[{index}] invalid: {exc}") from exc
            if campaign.id in campaigns:
                raise FixtureError(f"{label}: campaigns[{index}] duplicate id {campaign.id}")
            campaigns[campaign.id] = campaign
        return campaigns

    def get_campaigns(self, status: str | None = None) -> list[Campaign]:
        return [
            c.model_copy() for c in self._campaigns.values() if status is None or c.status == status
        ]

    def update_budget(self, campaign_id: str, daily_budget: int) -> Campaign:
        if isinstance(daily_budget, bool) or not isinstance(daily_budget, int):
            raise ValueError("daily_budget must be an int")
        if daily_budget < 0:
            raise ValueError("daily_budget must be >= 0")
        current = self._campaigns.get(campaign_id)
        if current is None:
            raise CampaignNotFoundError(campaign_id)
        updated = current.model_copy(update={"daily_budget": daily_budget})
        self._campaigns[campaign_id] = updated
        return updated
