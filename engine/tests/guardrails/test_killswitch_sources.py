import pytest
from conftest import make_change

from ads_pilot_engine.guardrails import (
    KillSwitchActive,
    clear_sources,
    is_active,
    register_source,
)
from ads_pilot_engine.store.neon import NeonKillSwitchSource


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
        if self.conn.error:
            raise RuntimeError("db down")
        self.conn.queries.append(sql)

    def fetchone(self):
        return self.conn.row


class FakeConn:
    def __init__(self, row=(False,), error=False):
        self.row = row
        self.error = error
        self.queries = []
        self.closed = False

    def cursor(self):
        return FakeCursor(self)

    def close(self):
        self.closed = True


def test_source_flip_reflected_on_next_call(config):
    state = {"engaged": False}
    register_source(lambda: state["engaged"])
    assert is_active(config) is False
    state["engaged"] = True
    assert is_active(config) is True
    state["engaged"] = False
    assert is_active(config) is False


def test_neon_source_flips_without_caching(config):
    conn = FakeConn(row=(False,))
    register_source(NeonKillSwitchSource("x", connect=lambda _: conn))
    assert is_active(config) is False
    conn.row = (True,)
    assert is_active(config) is True
    conn.row = (False,)
    assert is_active(config) is False
    assert len(conn.queries) == 3
    assert conn.closed


def test_connection_error_fails_closed(config):
    def boom(_):
        raise ConnectionError("no db")

    register_source(NeonKillSwitchSource("x", connect=boom))
    assert is_active(config) is True


def test_query_error_fails_closed(config):
    register_source(NeonKillSwitchSource("x", connect=lambda _: FakeConn(error=True)))
    assert is_active(config) is True


def test_missing_row_fails_closed(config):
    register_source(NeonKillSwitchSource("x", connect=lambda _: FakeConn(row=None)))
    assert is_active(config) is True


def _blocked(audit):
    return [e for e in audit.entries() if e["result"] == "BLOCKED_KILL_SWITCH"]


def test_source_blocks_apply(executor, audit, applier):
    register_source(lambda: True)
    with pytest.raises(KillSwitchActive):
        executor.apply(make_change())
    assert applier.calls == []
    assert len(_blocked(audit)) == 1


def test_source_blocks_apply_batch(executor, audit, applier):
    register_source(lambda: True)
    with pytest.raises(KillSwitchActive):
        executor.apply_batch([make_change(), make_change()])
    assert applier.calls == []
    assert len(_blocked(audit)) == 2


def test_source_blocks_retry(executor, audit, applier):
    change = make_change()
    state = {"engaged": True}
    register_source(lambda: state["engaged"])
    with pytest.raises(KillSwitchActive):
        executor.apply(change)
    with pytest.raises(KillSwitchActive):
        executor.retry(change.change_id)
    assert applier.calls == []
    assert len(_blocked(audit)) == 2
    state["engaged"] = False
    executor.retry(change.change_id)
    assert len(applier.calls) == 1
