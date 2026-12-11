"""Neon store. psycopg is imported lazily so the core install never needs it.

``audit_log`` is append-only: rows are only ever inserted with ``ON CONFLICT DO NOTHING``.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Callable, Iterable
from importlib import resources
from typing import Any

from ..adapters.models import Campaign

Connect = Callable[[str], Any]

_UPSERT_CAMPAIGN = """
INSERT INTO campaigns
    (id, name, status, objective, currency, daily_budget_cents, spend, roas, cpa, synced_at)
VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, now())
ON CONFLICT (id) DO UPDATE SET
    name = EXCLUDED.name,
    status = EXCLUDED.status,
    objective = EXCLUDED.objective,
    currency = EXCLUDED.currency,
    daily_budget_cents = EXCLUDED.daily_budget_cents,
    spend = EXCLUDED.spend,
    roas = EXCLUDED.roas,
    cpa = EXCLUDED.cpa,
    synced_at = now()
"""

_INSERT_AUDIT = """
INSERT INTO audit_log
    (entry_key, ts, account_id, campaign_id, field, old_value, new_value,
     rule, result, reason, change_id)
VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
ON CONFLICT (entry_key) DO NOTHING
"""

_READ_KILL_SWITCH = "SELECT engaged FROM kill_switch WHERE id = 1"


def default_connect(conninfo: str) -> Any:
    import psycopg  # lazy: only needed when talking to Neon

    return psycopg.connect(conninfo)


def entry_key(entry: dict[str, str]) -> str:
    canonical = json.dumps(entry, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def apply_schema(conn: Any) -> None:
    sql = resources.files("ads_pilot_engine.store").joinpath("schema.sql").read_text("utf-8")
    with conn.cursor() as cur:
        cur.execute(sql)
    conn.commit()


def sync_campaigns(conn: Any, campaigns: Iterable[Campaign]) -> int:
    n = 0
    with conn.cursor() as cur:
        for c in campaigns:
            cur.execute(
                _UPSERT_CAMPAIGN,
                (
                    c.id,
                    c.name,
                    c.status,
                    c.objective,
                    c.currency,
                    c.daily_budget,
                    c.spend,
                    c.roas,
                    c.cpa,
                ),
            )
            n += 1
    conn.commit()
    return n


def sync_audit(conn: Any, entries: Iterable[dict[str, str]]) -> int:
    n = 0
    with conn.cursor() as cur:
        for e in entries:
            cur.execute(
                _INSERT_AUDIT,
                (
                    entry_key(e),
                    e["timestamp"],
                    e["account_id"],
                    e["campaign_id"],
                    e["field"],
                    e["old_value"],
                    e["new_value"],
                    e["rule"],
                    e["result"],
                    e["reason"],
                    e["change_id"],
                ),
            )
            n += 1
    conn.commit()
    return n


def read_kill_switch(conn: Any) -> bool:
    with conn.cursor() as cur:
        cur.execute(_READ_KILL_SWITCH)
        row = cur.fetchone()
    if row is None:
        return True  # fail closed
    return bool(row[0])


class NeonKillSwitchSource:
    """Callable kill-switch source: fresh query per call, fails closed (True) on any error."""

    def __init__(self, conninfo: str, connect: Connect | None = None) -> None:
        self.conninfo = conninfo
        self._connect = connect

    def __call__(self) -> bool:
        try:
            connect = self._connect or default_connect
            conn = connect(self.conninfo)
            try:
                return read_kill_switch(conn)
            finally:
                conn.close()
        except Exception:
            return True
