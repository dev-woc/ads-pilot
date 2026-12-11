import logging
from datetime import date
from decimal import Decimal

import pytest

from ads_pilot_engine.adapters import (
    CampaignNotFoundError,
    MetaAdapterDisabled,
    MetaApiError,
    MetaLiveAdapter,
    MetaLiveConfig,
    UnsupportedCurrencyError,
    load_meta_config,
)
from ads_pilot_engine.guardrails import GuardrailConfig
from ads_pilot_engine.optimizer import OptimizerConfig, run_optimization
from ads_pilot_engine.optimizer.config import CampaignTargets

SENTINEL = "SENTINEL-TOKEN-do-not-leak-123"
ACT = "act_1234567890"
BASE = "https://graph.facebook.com/v25.0"


@pytest.fixture(autouse=True)
def _no_network(monkeypatch):
    def boom(*a, **k):
        raise AssertionError("network access attempted")

    monkeypatch.setattr("urllib.request.urlopen", boom)


def live_config(**kw) -> MetaLiveConfig:
    base = dict(
        enabled=True,
        ad_account_id=ACT,
        confirmed_daily_cap=Decimal("50"),
        confirmed_total_cap=Decimal("1000"),
        caps_confirmed_by="tester",
        caps_confirmed_at=date(2026, 1, 1),
    )
    base.update(kw)
    return MetaLiveConfig(**base)


class FakeTransport:
    def __init__(self):
        self.calls: list[tuple[str, str, dict]] = []
        self.currency = "USD"
        self.campaign_pages: list[dict] = [
            {
                "data": [
                    {
                        "id": "111",
                        "name": "A",
                        "status": "ACTIVE",
                        "objective": "OUTCOME_SALES",
                        "daily_budget": "5000",
                    },
                    {"id": "112", "name": "no budget", "status": "ACTIVE", "objective": "X"},
                ],
                "paging": {"next": f"{BASE}/{ACT}/campaigns?after=p2&access_token={SENTINEL}"},
            },
            {
                "data": [
                    {
                        "id": "113",
                        "name": "B",
                        "status": "PAUSED",
                        "objective": "OUTCOME_SALES",
                        "daily_budget": "2000",
                    }
                ]
            },
        ]
        self.insight_pages: list[dict] = [
            {
                "data": [],
                "paging": {"next": f"{BASE}/{ACT}/insights?after=p2&access_token={SENTINEL}"},
            },
            {
                "data": [
                    {
                        "campaign_id": "111",
                        "spend": "12.34",
                        "purchase_roas": [{"action_type": "omni_purchase", "value": "3.5"}],
                        "cost_per_action_type": [
                            {"action_type": "link_click", "value": "0.5"},
                            {"action_type": "purchase", "value": "8.25"},
                        ],
                    }
                ]
            },
        ]
        self.post_response: dict = {"success": True}
        self.error: dict | None = None

    def request(self, method, url, params):
        self.calls.append((method, url, dict(params)))
        if self.error is not None:
            return self.error
        if method == "POST":
            cid = url.rsplit("/", 1)[-1]
            if self.post_response.get("success") is True:
                for page in self.campaign_pages:
                    for row in page["data"]:
                        if row["id"] == cid:
                            row["daily_budget"] = str(params["daily_budget"])
            return self.post_response
        if url.endswith(f"/{ACT}"):
            return {"currency": self.currency, "id": ACT}
        if "/campaigns" in url:
            return self.campaign_pages[1 if "after=p2" in url else 0]
        if "/insights" in url:
            return self.insight_pages[1 if "after=p2" in url else 0]
        raise AssertionError(url)


@pytest.fixture
def fake():
    return FakeTransport()


@pytest.fixture
def adapter(fake):
    return MetaLiveAdapter(live_config(), SENTINEL, fake)


def test_default_config_disabled():
    assert MetaLiveConfig().enabled is False
    assert load_meta_config(None).enabled is False


def test_load_meta_config_missing_table_and_toml(tmp_path):
    p = tmp_path / "c.toml"
    p.write_text("[guardrails]\ndaily_cap = 1\n")
    assert load_meta_config(p).enabled is False
    p.write_text('[meta]\nenabled = false\napi_version = "v26.0"\n')
    assert load_meta_config(p).api_version == "v26.0"


@pytest.mark.parametrize(
    "field",
    [
        "ad_account_id",
        "confirmed_daily_cap",
        "confirmed_total_cap",
        "caps_confirmed_by",
        "caps_confirmed_at",
    ],
)
def test_enabled_requires_each_precondition(field):
    from ads_pilot_engine.adapters import MetaConfigError

    with pytest.raises(MetaConfigError, match=field):
        live_config(**{field: None})


def test_enabled_requires_positive_caps():
    from ads_pilot_engine.adapters import MetaConfigError

    with pytest.raises(MetaConfigError):
        live_config(confirmed_daily_cap=Decimal("0"))


def test_constructor_disabled_raises_before_io(fake):
    with pytest.raises(MetaAdapterDisabled):
        MetaLiveAdapter(MetaLiveConfig(), SENTINEL, fake)
    assert fake.calls == []


def test_pagination_and_mapping(adapter, fake, caplog):
    with caplog.at_level(logging.WARNING):
        campaigns = adapter.get_campaigns()
    assert [c.id for c in campaigns] == ["111", "113"]  # 112 has no daily_budget
    a, b = campaigns
    assert a.daily_budget == 5000 and a.currency == "USD"
    assert a.spend == Decimal("12.34")
    assert a.roas == Decimal("3.5")
    assert a.cpa == Decimal("8.25")
    assert b.spend == Decimal("0") and b.roas is None and b.cpa is None
    assert "112" in caplog.text
    urls = [c[1] for c in fake.calls]
    assert any("after=p2" in u and "/campaigns" in u for u in urls)
    assert any("after=p2" in u and "/insights" in u for u in urls)
    assert sum(1 for u in urls if u.endswith(f"/{ACT}")) == 1


def test_empty_page_with_next_is_followed(adapter):
    assert len(adapter.get_campaigns()) == 2  # first insights page is empty but has next


def test_status_filter(adapter):
    assert [c.id for c in adapter.get_campaigns("PAUSED")] == ["113"]
    assert adapter.get_campaigns("DELETED") == []


def test_non_usd_currency_raises(adapter, fake):
    fake.currency = "JPY"
    with pytest.raises(UnsupportedCurrencyError):
        adapter.get_campaigns()


def test_update_budget_posts_int(adapter, fake):
    updated = adapter.update_budget("111", 7000)
    assert updated.daily_budget == 7000
    posts = [c for c in fake.calls if c[0] == "POST"]
    assert len(posts) == 1
    assert posts[0][1] == f"{BASE}/111"
    assert posts[0][2]["daily_budget"] == 7000
    assert isinstance(posts[0][2]["daily_budget"], int)


def test_update_budget_failure(adapter, fake):
    fake.post_response = {"success": False}
    with pytest.raises(MetaApiError):
        adapter.update_budget("111", 7000)


@pytest.mark.parametrize("bad", [True, -1, 1.5, "5"])
def test_update_budget_rejects_bad_values(adapter, fake, bad):
    with pytest.raises(ValueError):
        adapter.update_budget("111", bad)
    assert not [c for c in fake.calls if c[0] == "POST"]


def test_update_budget_unknown_id(adapter, fake):
    with pytest.raises(CampaignNotFoundError):
        adapter.update_budget("999", 100)
    assert not [c for c in fake.calls if c[0] == "POST"]


def test_token_not_in_repr(adapter):
    assert SENTINEL not in repr(adapter)
    assert SENTINEL not in str(adapter)


def test_token_not_in_graph_error(adapter, fake, caplog):
    fake.error = {"error": {"code": 190, "message": f"Invalid OAuth token {SENTINEL}"}}
    with caplog.at_level(logging.DEBUG):
        with pytest.raises(MetaApiError) as ei:
            adapter.get_campaigns()
    assert ei.value.code == 190
    assert SENTINEL not in str(ei.value) and SENTINEL not in repr(ei.value)
    assert "***" in str(ei.value)
    assert SENTINEL not in caplog.text


def test_token_not_in_transport_exception(fake):
    class Boom:
        def request(self, method, url, params):
            raise OSError(f"failed {url} {params['access_token']}")

    adapter = MetaLiveAdapter(live_config(), SENTINEL, Boom())
    with pytest.raises(MetaApiError) as ei:
        adapter.get_campaigns()
    assert SENTINEL not in str(ei.value)
    assert ei.value.__cause__ is None


def test_token_not_in_logs_for_normal_run(adapter, caplog):
    with caplog.at_level(logging.DEBUG):
        adapter.get_campaigns()
    assert SENTINEL not in caplog.text


def test_run_optimization_with_live_adapter(adapter, tmp_path):
    cfg = OptimizerConfig(
        account_id=ACT,
        targets={"111": CampaignTargets(roas_target=Decimal("2"), cpa_ceiling=Decimal("5"))},
    )
    guard = GuardrailConfig(
        daily_cap=Decimal("1000"), total_cap=Decimal("100000"), audit_log_path=tmp_path / "a.jsonl"
    )
    result = run_optimization(adapter, cfg, guard)
    assert not result.errors
    assert result.audit_entries
