# ads-pilot engine

Python package. A live Meta adapter exists but is gated OFF (disabled by default).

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

## Real Meta adapter (flag OFF)

`MetaLiveAdapter` implements the same `CampaignAdapter` interface as the mock, using stdlib
`urllib` only. It is **disabled by default**; `build_adapter(meta, guardrails)` returns the mock
unless `[meta] enabled = true`. See `meta.example.toml`. The flag stays OFF and is **not flipped
in this issue**.

The default `api_version = "v25.0"` is still supported, but the current version is v27.0 (Nov 4, 2026), so it must be re-confirmed before enabling (https://developers.facebook.com/docs/graph-api/changelog).

Per `docs/PRD.md` v2, this work is parked, and enabling it also waits on WAY-118 (kill-switch auth).

**`[meta]` keys** (same `.json`/`.toml` file as `[guardrails]`): `enabled` (default `false`),
`ad_account_id` (`act_<digits>`), `confirmed_daily_cap`, `confirmed_total_cap`,
`caps_confirmed_by`, `caps_confirmed_at`, `api_version` (default `v25.0`; re-confirm before
enabling), `cpa_action_type` (default `purchase`), `request_timeout_s` (default 30).

**Enable preconditions**: `enabled = true` requires `ad_account_id`, both confirmed caps (> 0),
`caps_confirmed_by` and `caps_confirmed_at`. The factory additionally requires the confirmed caps
to equal the `[guardrails]` `daily_cap`/`total_cap` and a non-empty `META_ACCESS_TOKEN`.

**Token**: read from the `META_ACCESS_TOKEN` env var (see `.env.example` at the repo root; never commit `.env`;
load with `set -a; . ./.env; set +a`). It is held as a `SecretStr` and redacted (`***`) from the
adapter `repr`, every exception message and every log line.

**Units**: budgets are minor units. Only currencies with offset 100 (USD) are allowed, so
`daily_budget=1` means $0.01. Other currencies raise `UnsupportedCurrencyError`. The docs state
the offset for bids; that it applies to `daily_budget` is unverified.
