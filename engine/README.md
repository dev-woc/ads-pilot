# ads-pilot engine

Python package (scaffold only; no Meta API calls).

```bash
cd engine
pip install -e ".[dev]"
ruff check . && ruff format --check .
pytest
```

## Mock Meta adapter

`ads_pilot_engine.adapters.MockMetaAdapter` serves campaigns from a bundled JSON fixture
(`adapters/fixtures/meta_campaigns.json`). MOCK — fixtures only, no network. Budgets are
integers in currency minor units (cents); this is an assumption, since the Marketing API docs
do not state the unit for `daily_budget`.
## Guardrails

`ads_pilot_engine.guardrails` enforces spend caps, a kill-switch and an
append-only audit log around any change applier (injected; no live API code).

**Config** (`GuardrailConfig`, loaded via `load_config(path)` from JSON or TOML;
money is `Decimal`):

| key              | meaning                                                 |
| ---------------- | ------------------------------------------------------- |
| `daily_cap`      | max new daily budget, > 0 (mock default 50)             |
| `total_cap`      | max `spend_to_date + new daily budget`, > 0 (mock 1000) |
| `kill_switch`    | `true` halts all changes (default `false`)              |
| `audit_log_path` | JSONL audit file                                        |

**Kill-switch**: active if `kill_switch` is set in config, the CLI flag
`--kill-switch` is passed, or env var `ADS_PILOT_KILL_SWITCH` is `1`/`true`.
It is re-read on every check; `apply`, `apply_batch` and `retry` all check it first.

**Audit log**: append-only JSON Lines, one record per attempt, keys in order:
`timestamp` (UTC ISO-8601), `account_id`, `campaign_id`, `field`, `old_value`,
`new_value`, `rule`, `result` (`PASS`, `FAIL`, `BLOCKED_KILL_SWITCH`), `reason`,
`change_id`. `format_human(entry)` renders a one-line view, e.g.
`2026-12-10T12:00:00Z acct/camp daily_budget 20 -> 80 rule=X FAIL (exceeds daily_cap 50)`.
