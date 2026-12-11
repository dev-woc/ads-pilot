import copy
import json
import socket
from decimal import Decimal
from importlib import resources

import pytest

from ads_pilot_engine.adapters import (
    Campaign,
    CampaignNotFoundError,
    FixtureError,
    MockMetaAdapter,
)


def _bundled() -> dict:
    res = resources.files("ads_pilot_engine.adapters").joinpath("fixtures", "meta_campaigns.json")
    return json.loads(res.read_text(encoding="utf-8"))


def _write(tmp_path, payload) -> object:
    path = tmp_path / "fixture.json"
    path.write_text(payload if isinstance(payload, str) else json.dumps(payload))
    return path


def _row(**overrides) -> dict:
    row = copy.deepcopy(_bundled()["campaigns"][0])
    row.update(overrides)
    return row


# ---- read path ----


def test_default_fixture_loads():
    campaigns = MockMetaAdapter().get_campaigns()
    assert len(campaigns) >= 5
    for c in campaigns:
        assert isinstance(c, Campaign)
        assert isinstance(c.daily_budget, int)
        assert isinstance(c.spend, Decimal)
        assert c.roas is None or isinstance(c.roas, Decimal)
        assert c.cpa is None or isinstance(c.cpa, Decimal)
    assert any(c.roas is None and c.cpa is None for c in campaigns)


def test_status_filter():
    adapter = MockMetaAdapter()
    active = adapter.get_campaigns(status="ACTIVE")
    paused = adapter.get_campaigns(status="PAUSED")
    assert active and paused
    assert all(c.status == "ACTIVE" for c in active)
    assert all(c.status == "PAUSED" for c in paused)
    assert len(active) + len(paused) == len(adapter.get_campaigns())


# ---- update path ----


def test_update_budget_persists_and_leaves_others_and_file_alone():
    from ads_pilot_engine.adapters import mock_meta

    fixture = resources.files("ads_pilot_engine.adapters").joinpath(
        "fixtures", "meta_campaigns.json"
    )
    before_bytes = fixture.read_bytes()
    adapter = MockMetaAdapter()
    before = {c.id: c for c in adapter.get_campaigns()}
    target = next(iter(before))
    updated = adapter.update_budget(target, 7777)
    assert updated.daily_budget == 7777
    after = {c.id: c for c in adapter.get_campaigns()}
    assert after[target].daily_budget == 7777
    for cid, c in before.items():
        if cid != target:
            assert after[cid] == c
    assert fixture.read_bytes() == before_bytes
    assert (
        mock_meta.MockMetaAdapter().get_campaigns()[0].daily_budget == before[target].daily_budget
    )


def test_update_budget_unknown_id():
    with pytest.raises(CampaignNotFoundError):
        MockMetaAdapter().update_budget("999", 100)


@pytest.mark.parametrize("bad", [-1, 10.5, True, "100"])
def test_update_budget_invalid_value(bad):
    adapter = MockMetaAdapter()
    cid = adapter.get_campaigns()[0].id
    with pytest.raises(ValueError):
        adapter.update_budget(cid, bad)


# ---- malformed fixtures ----


def test_nonexistent_path(tmp_path):
    with pytest.raises(FixtureError):
        MockMetaAdapter(tmp_path / "nope.json")


def test_invalid_json(tmp_path):
    with pytest.raises(FixtureError):
        MockMetaAdapter(_write(tmp_path, "{not json"))


def test_missing_campaigns_key(tmp_path):
    with pytest.raises(FixtureError):
        MockMetaAdapter(_write(tmp_path, {"account_id": "act_1"}))


def test_campaigns_not_a_list(tmp_path):
    with pytest.raises(FixtureError):
        MockMetaAdapter(_write(tmp_path, {"campaigns": {}}))


def test_row_missing_required_field(tmp_path):
    row = _row()
    del row["daily_budget"]
    with pytest.raises(FixtureError, match=r"campaigns\[0\]"):
        MockMetaAdapter(_write(tmp_path, {"campaigns": [row]}))


@pytest.mark.parametrize(
    "overrides",
    [
        {"daily_budget": "abc"},
        {"spend": "-1"},
        {"unexpected": 1},
        {"status": "BOGUS"},
        {"id": "abc"},
    ],
)
def test_bad_row_values(tmp_path, overrides):
    with pytest.raises(FixtureError):
        MockMetaAdapter(_write(tmp_path, {"campaigns": [_row(**overrides)]}))


def test_duplicate_id(tmp_path):
    with pytest.raises(FixtureError, match="duplicate"):
        MockMetaAdapter(_write(tmp_path, {"campaigns": [_row(), _row()]}))


# ---- no network ----


def test_no_network(monkeypatch):
    def boom(*args, **kwargs):
        raise AssertionError("network access attempted")

    monkeypatch.setattr(socket.socket, "connect", boom)
    monkeypatch.setattr(socket, "create_connection", boom)
    adapter = MockMetaAdapter()
    cid = adapter.get_campaigns()[0].id
    assert adapter.update_budget(cid, 5000).daily_budget == 5000
