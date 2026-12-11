import subprocess
import sys

import pytest

from ads_pilot_engine.adapters.mock_meta import MockMetaAdapter
from ads_pilot_engine.guardrails import clear_sources
from ads_pilot_engine.store.neon import apply_schema, entry_key, sync_audit, sync_campaigns


@pytest.fixture(autouse=True)
def _clear_sources():
    clear_sources()
    yield
    clear_sources()


class FakeCursor:
    def __init__(self, conn):
        self.conn = conn

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, sql, params=None):
        self.conn.executed.append((sql, params))


class FakeConn:
    def __init__(self):
        self.executed = []
        self.commits = 0

    def cursor(self):
        return FakeCursor(self)

    def commit(self):
        self.commits += 1


ENTRY = {
    "timestamp": "2026-01-02T03:04:05Z",
    "account_id": "acct",
    "campaign_id": "1",
    "field": "daily_budget",
    "old_value": "10",
    "new_value": "20",
    "rule": "R",
    "result": "PASS",
    "reason": "ok",
    "change_id": "abc",
}


def test_sync_audit_is_append_only():
    conn = FakeConn()
    assert sync_audit(conn, [ENTRY, dict(ENTRY, change_id="def")]) == 2
    assert conn.commits == 1
    for sql, params in conn.executed:
        norm = " ".join(sql.upper().split())
        assert "ON CONFLICT (ENTRY_KEY) DO NOTHING" in norm
        assert "UPDATE" not in norm
        assert "DELETE" not in norm
        assert params[0] == entry_key(ENTRY) or params[-1] == "def"


def test_entry_key_is_stable_and_distinct():
    assert entry_key(ENTRY) == entry_key(dict(reversed(list(ENTRY.items()))))
    assert entry_key(ENTRY) != entry_key(dict(ENTRY, change_id="x"))


def test_sync_campaigns_upserts():
    conn = FakeConn()
    campaigns = MockMetaAdapter().get_campaigns()
    assert sync_campaigns(conn, campaigns) == len(campaigns)
    for sql, _ in conn.executed:
        assert "ON CONFLICT (id) DO UPDATE" in sql
    assert conn.executed[0][1][0] == campaigns[0].id


def test_apply_schema_runs_idempotent_sql():
    conn = FakeConn()
    apply_schema(conn)
    sql = conn.executed[0][0]
    assert "CREATE TABLE IF NOT EXISTS campaigns" in sql
    assert "CREATE TABLE IF NOT EXISTS audit_log" in sql
    assert "CREATE TABLE IF NOT EXISTS kill_switch" in sql
    assert "ON CONFLICT DO NOTHING" in sql


def test_optimizer_without_database_url_never_imports_psycopg(tmp_path):
    code = (
        "import os, sys\n"
        "os.environ.pop('DATABASE_URL', None)\n"
        "from ads_pilot_engine.optimizer.__main__ import main\n"
        f"main(['--audit-log', {str(tmp_path / 'a.jsonl')!r}])\n"
        "assert 'psycopg' not in sys.modules\n"
        "import ads_pilot_engine.store\n"
        "assert 'psycopg' not in sys.modules\n"
    )
    proc = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True)
    assert proc.returncode == 0, proc.stderr
