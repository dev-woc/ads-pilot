# ads-pilot engine

Python package. A live Meta adapter exists but is gated OFF (disabled by default).

```bash
cd engine
pip install -e ".[dev]"
ruff check . && ruff format --check .
pytest
```

## Campaign brief generator

`ads_pilot_engine.brief` turns a structured input into a Meta campaign brief: objective,
audience targeting, a budget split across proposed ad sets, a bidding strategy, and the
reasoning behind each choice. It is a drafting tool — it never calls an ads API or moves
budget. All money is `Decimal`, never float.

```bash
python -m ads_pilot_engine.brief --input brief.json [--format json|markdown] [--no-llm]
```

```python
from ads_pilot_engine.brief import generate_brief

brief = generate_brief({...})  # rule-based (no provider configured)
brief = generate_brief({...}, llm=llm)  # LLM-refined audiences, budgets recomputed locally
```

**Input fields** (`CampaignBriefInput`, `extra="forbid"` — unknown keys are rejected):

| field              | meaning                                                        |
| ------------------ | -------------------------------------------------------------- |
| `product_offer`    | what is being advertised (e.g. daycare enrollment)              |
| `target_customer`  | who it is for                                                  |
| `weekly_budget`    | the confirmed weekly cap, USD (source of truth, see PRD §2)     |
| `goal`             | `minimize_cpa_leads` (the only goal implemented)                |
| `min_weekly_leads` | optional lead-volume floor, `>= 1`                              |
| `geo`              | `center_label`, optional `lat`/`lon`, `radius`, `distance_unit` |
| `platform`         | `meta`                                                          |

`geo.radius` must be 0.63–50 miles (default) or 1–80 km, per
<https://developers.facebook.com/docs/marketing-api/audiences/reference/basic-targeting>.
Objective values are the current `OUTCOME_*` set and bid strategies are the documented four;
both come from
<https://developers.facebook.com/docs/marketing-api/reference/ad-campaign-group/>.
The legacy `CONVERSIONS` objective and the deprecated `TARGET_COST` strategy are rejected.
Placements stay free-text strings: the targeting reference only confirms `facebook` and
`audience_network`, so they are not validated as an enum.

**Exit codes**: `0` success, `2` invalid input — a one-line `error: ...` on stderr and no
traceback. A weekly budget too small to fund even one ad set raises `SplitError` (a
`BriefError`), never a bare pydantic `ValidationError`; the CLI exits 2 for it. Sub-cent
money (`"0.004"`, `0.004`, `Decimal("0.004")`) is rejected the same way for `weekly_budget`,
`geo.radius` and `bidding.bid_amount`: one `mode="before"` money validator rejects booleans,
non-finite values, non-positives and anything that quantizes to `0.00`.

**Budget split**: shares are computed in integer cents by largest remainder, so the ad-set
budgets sum to the cap *exactly* and nothing exceeds it. `MIN_AD_SET_WEEKLY = $7.00`
($1.00/day) is an **assumption** — Meta's documented minimum daily budget per ad set for USD
was not verified for this issue. Lower-weight ad sets are dropped until every remaining one
meets it.

**LLM provider** (optional). The `anthropic` SDK is an optional extra, not a core dependency:
`pip install -e ".[llm]"`. `select_llm()` reads `ANTHROPIC_API_KEY` and returns `None` when it
is unset; `ADS_PILOT_LLM_MODEL` overrides the model (default `claude-sonnet-5-5`). The key is
never logged, printed or stored on the instance. The rule-based brief is always built first;
if the LLM reply is malformed, fails validation, or proposes budgets over the cap, the
generator falls back to it and appends a warning. Without a key the brief carries
`needs-jordan: no LLM provider key set; rule-based brief`.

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
