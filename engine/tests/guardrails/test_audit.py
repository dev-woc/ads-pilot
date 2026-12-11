from decimal import Decimal

from ads_pilot_engine.guardrails import AuditLog, format_human

KEYS = [
    "timestamp",
    "account_id",
    "campaign_id",
    "field",
    "old_value",
    "new_value",
    "rule",
    "result",
    "reason",
    "change_id",
]


def _append(log, result="PASS", new="80"):
    return log.append(
        account_id="acct",
        campaign_id="camp",
        field="daily_budget",
        old_value=Decimal("20"),
        new_value=Decimal(new),
        rule="X",
        result=result,
        reason="r",
    )


def test_entry_shape_and_key_order(tmp_path):
    log = AuditLog(tmp_path / "a.jsonl")
    _append(log)
    (entry,) = log.entries()
    assert list(entry) == KEYS
    assert entry["timestamp"].endswith("Z")


def test_format_human():
    entry = {
        "timestamp": "2026-12-10T12:00:00Z",
        "account_id": "acct",
        "campaign_id": "camp",
        "field": "daily_budget",
        "old_value": "20",
        "new_value": "80",
        "rule": "X",
        "result": "FAIL",
        "reason": "exceeds daily_cap 50",
        "change_id": "id",
    }
    assert format_human(entry) == (
        "2026-12-10T12:00:00Z acct/camp daily_budget 20 -> 80 rule=X FAIL (exceeds daily_cap 50)"
    )


def test_append_only(tmp_path):
    path = tmp_path / "a.jsonl"
    _append(AuditLog(path), new="1")
    first = path.read_text()
    _append(AuditLog(path), new="2")
    assert path.read_text().startswith(first)
    assert len(AuditLog(path).entries()) == 2


def test_no_mutating_api():
    public = {n for n in dir(AuditLog) if not n.startswith("_")}
    assert public == {"append", "entries", "path"} or public == {"append", "entries"}
