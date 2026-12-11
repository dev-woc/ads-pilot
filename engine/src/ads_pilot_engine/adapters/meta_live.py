"""Real Meta Marketing API adapter (gated by ``MetaLiveConfig.enabled``, default OFF).

Stdlib ``urllib`` only. All network I/O goes through an injectable ``Transport``.
The access token is held as a ``SecretStr`` and redacted from every message and log line.
"""

from __future__ import annotations

import json
import logging
import urllib.error
import urllib.parse
import urllib.request
from decimal import Decimal, InvalidOperation
from typing import Any, Protocol

from pydantic import SecretStr, ValidationError

from .meta_config import MetaLiveConfig
from .mock_meta import CampaignNotFoundError
from .models import Campaign

logger = logging.getLogger(__name__)

GRAPH_HOST = "https://graph.facebook.com"
# Currencies whose Graph API minor-unit offset is 100 (cents). Do not add others unverified.
OFFSET_100_CURRENCIES = frozenset({"USD"})
_ROAS_ACTION_TYPES = ("omni_purchase", "purchase")
_STATUSES = {"ACTIVE", "PAUSED", "DELETED", "ARCHIVED"}
_MAX_PAGES = 1000

_CODE_HINTS = {
    190: "invalid or expired access token",
    200: "missing permissions",
    613: "rate limit reached",
    80004: "rate limit reached",
    2635: "API version deprecated",
}


class MetaAdapterDisabled(RuntimeError):
    """The live adapter was built while the feature flag is off."""


class UnsupportedCurrencyError(ValueError):
    """The account currency is not in the offset-100 allowlist."""


class MetaApiError(RuntimeError):
    def __init__(self, code: int | None, message: str) -> None:
        self.code = code
        self.message = message
        hint = _CODE_HINTS.get(code) if code is not None else None
        text = f"Meta API error {code}: {message}"
        if hint:
            text += f" ({hint})"
        super().__init__(text)


def _redact(text: str, token: str) -> str:
    return text.replace(token, "***") if token else text


class Transport(Protocol):
    def request(self, method: str, url: str, params: dict[str, Any]) -> dict[str, Any]: ...


class UrllibTransport:
    """The only code that touches the network."""

    def __init__(self, timeout_s: float = 30) -> None:
        self._timeout = timeout_s

    def request(self, method: str, url: str, params: dict[str, Any]) -> dict[str, Any]:
        data = None
        if method == "GET":
            if params:
                sep = "&" if "?" in url else "?"
                url = url + sep + urllib.parse.urlencode(params)
        else:
            data = urllib.parse.urlencode(params).encode()
        req = urllib.request.Request(url, data=data, method=method)
        try:
            with urllib.request.urlopen(req, timeout=self._timeout) as resp:
                body = resp.read()
        except urllib.error.HTTPError as exc:
            err_body = exc.read()
            try:
                parsed = json.loads(err_body)
            except ValueError:
                raise MetaApiError(exc.code, "non-JSON error response") from None
            if isinstance(parsed, dict):
                return parsed
            raise MetaApiError(exc.code, "unexpected error response") from None
        parsed = json.loads(body)
        if not isinstance(parsed, dict):
            raise MetaApiError(None, "unexpected response shape")
        return parsed


class MetaLiveAdapter:
    """Implements ``CampaignAdapter`` against the real Graph API. Budgets are minor units."""

    def __init__(
        self,
        config: MetaLiveConfig,
        access_token: SecretStr | str,
        transport: Transport | None = None,
    ) -> None:
        if config.enabled is not True:
            raise MetaAdapterDisabled("meta live adapter is disabled (meta.enabled is false)")
        self._config = config
        self._token = (
            access_token if isinstance(access_token, SecretStr) else SecretStr(access_token)
        )
        self._transport: Transport = transport or UrllibTransport(config.request_timeout_s)
        self._account = str(config.ad_account_id)

    def __repr__(self) -> str:
        return (
            f"MetaLiveAdapter(account={self._account!r}, api_version={self._config.api_version!r})"
        )

    __str__ = __repr__

    # -- plumbing -----------------------------------------------------------------------
    def _url(self, path: str) -> str:
        return f"{GRAPH_HOST}/{self._config.api_version}/{path}"

    def _call(self, method: str, url: str, params: dict[str, Any]) -> dict[str, Any]:
        token = self._token.get_secret_value()
        sent = dict(params)
        if "access_token=" not in url:
            sent["access_token"] = token
        try:
            body = self._transport.request(method, url, sent)
        except MetaApiError as exc:
            raise MetaApiError(exc.code, _redact(exc.message, token)) from None
        except Exception as exc:  # noqa: BLE001 - never leak the token via chained errors
            raise MetaApiError(None, _redact(f"{type(exc).__name__}: {exc}", token)) from None
        err = body.get("error")
        if isinstance(err, dict):
            code = err.get("code")
            raise MetaApiError(
                code if isinstance(code, int) else None,
                _redact(str(err.get("message", "unknown error")), token),
            )
        return body

    def _paged(self, path: str, params: dict[str, Any]) -> list[dict[str, Any]]:
        rows: list[dict[str, Any]] = []
        url, current = self._url(path), params
        seen: set[str] = set()
        for _ in range(_MAX_PAGES):
            body = self._call("GET", url, current)
            data = body.get("data")
            if isinstance(data, list):
                rows.extend(r for r in data if isinstance(r, dict))
            paging = body.get("paging")
            nxt = paging.get("next") if isinstance(paging, dict) else None
            if not nxt:
                return rows
            if nxt in seen:
                raise MetaApiError(None, "pagination loop detected")
            seen.add(nxt)
            url, current = nxt, {}
        raise MetaApiError(None, "pagination exceeded page limit")

    # -- CampaignAdapter ----------------------------------------------------------------
    def _currency(self) -> str:
        body = self._call("GET", self._url(self._account), {"fields": "currency"})
        currency = body.get("currency")
        if currency not in OFFSET_100_CURRENCIES:
            raise UnsupportedCurrencyError(f"unsupported account currency: {currency!r}")
        return str(currency)

    def get_campaigns(self, status: str | None = None) -> list[Campaign]:
        currency = self._currency()
        rows = self._paged(
            f"{self._account}/campaigns",
            {"fields": "id,name,status,objective,daily_budget", "limit": 100},
        )
        insight_rows = self._paged(
            f"{self._account}/insights",
            {
                "level": "campaign",
                "fields": "campaign_id,spend,purchase_roas,cost_per_action_type",
                "date_preset": "maximum",
            },
        )
        insights = {str(r.get("campaign_id")): r for r in insight_rows}
        out: list[Campaign] = []
        for row in rows:
            campaign = self._map(row, insights.get(str(row.get("id"))), currency)
            if campaign is not None and (status is None or campaign.status == status):
                out.append(campaign)
        return out

    def _map(
        self, row: dict[str, Any], insight: dict[str, Any] | None, currency: str
    ) -> Campaign | None:
        cid = str(row.get("id"))
        budget = row.get("daily_budget")
        if budget in (None, ""):
            logger.warning("skipping campaign %s: no campaign-level daily_budget", cid)
            return None
        if row.get("status") not in _STATUSES:
            logger.warning("skipping campaign %s: unsupported status", cid)
            return None
        insight = insight or {}
        try:
            return Campaign(
                id=cid,
                name=str(row.get("name", "")),
                status=row["status"],
                objective=str(row.get("objective", "")),
                currency=currency,
                daily_budget=int(budget),
                spend=Decimal(str(insight.get("spend") or "0")),
                roas=_action_value(insight.get("purchase_roas"), _ROAS_ACTION_TYPES),
                cpa=_action_value(
                    insight.get("cost_per_action_type"), (self._config.cpa_action_type,)
                ),
            )
        except (ValidationError, ValueError, InvalidOperation, TypeError):
            logger.warning("skipping campaign %s: unparseable fields", cid)
            return None

    def update_budget(self, campaign_id: str, daily_budget: int) -> Campaign:
        if isinstance(daily_budget, bool) or not isinstance(daily_budget, int):
            raise ValueError("daily_budget must be an int")
        if daily_budget < 0:
            raise ValueError("daily_budget must be >= 0")
        if campaign_id not in {c.id for c in self.get_campaigns()}:
            raise CampaignNotFoundError(campaign_id)
        body = self._call("POST", self._url(campaign_id), {"daily_budget": daily_budget})
        if body.get("success") is not True:
            raise MetaApiError(None, "budget update was not acknowledged (success != true)")
        for campaign in self.get_campaigns():
            if campaign.id == campaign_id:
                return campaign
        raise CampaignNotFoundError(campaign_id)


def _action_value(entries: Any, wanted: tuple[str, ...]) -> Decimal | None:
    if not isinstance(entries, list):
        return None
    for action_type in wanted:
        for entry in entries:
            if isinstance(entry, dict) and entry.get("action_type") == action_type:
                return Decimal(str(entry["value"]))
    return None
