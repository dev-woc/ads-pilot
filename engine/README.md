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

## Creative generator

`ads_pilot_engine.creative` turns a campaign brief into Meta ad copy — headline, primary
text and description variants, plus image/video concept briefs — for each ad set in the
brief. Deterministic templates come first; an LLM can write the copy on top, but is never
required to import or run the package. Concepts are text descriptions only: no asset URLs,
no bytes, no upload handles. Nothing here calls a live ads API.

```python
from ads_pilot_engine.brief import generate_brief
from ads_pilot_engine.creative import generate_creative

brief = generate_brief({...})
creative = generate_creative(brief)  # templates, no provider configured
creative = generate_creative(brief, llm=llm, variants=3, policy="truncate")
```

```python
def generate_creative(
    brief: CampaignBrief,
    *,
    llm: BriefLLM | None = None,
    variants: int = 3,
    policy: Policy = "truncate",
    limits: MetaCopyLimits = META_LIMITS,
) -> CreativeSet
```

`variants` is how many distinct strings to aim for per field, and must be between 1 and
`limits.max_variants_per_field` (5 here). `policy` decides what happens to copy longer than
its field's limit: `"truncate"` cuts it at a word boundary, appends `…` and records a warning;
`"reject"` raises `CopyLimitError`. LLM copy goes through the same `enforce` call as template
copy, so over-long text is a policy question either way, not a special case. Any other LLM
failure (transport, malformed JSON, wrong shape, a missing ad set) falls back to the
templates with a warning. `generate_creative` raises `CreativeInputError` for an unusable
brief or argument.

**Copy limits** (`MetaCopyLimits`, all fields overridable). These are *recommended lengths
before Meta cuts the text off*, **not hard caps**:

| field          | default | source                                                                     |
| -------------- | ------- | -------------------------------------------------------------------------- |
| `primary_text` | 125     | [lookatyouradcopy.com](https://lookatyouradcopy.com/meta-ad-character-limits/) |
| `headline`     | 40      | top of the 27–40 range at [adspreview.us](https://adspreview.us/guides/facebook-ads-character-limits) |
| `description`  | 30      | [lookatyouradcopy.com](https://lookatyouradcopy.com/meta-ad-character-limits/) (adspreview.us: 25–30) |
| `max_variants_per_field` | 5 | up to 5 of each per ad |

The flat 125/40/30 triple and the 5-per-ad figure come from lookatyouradcopy.com, which
presents them as recommended lengths. adspreview.us gives the headline as a **range, 27–40**
— Facebook Feed shows about 27 characters before cutting off, Instagram 40, Reels up to 55 —
so the default `headline=40` is the loosest end of it and `MetaCopyLimits(headline=27)` is the
Feed-safe choice. Description is 25–30 recommended there. Meta's own Ads Guide for a Facebook
Feed image ad gives "Primary Text: 50–150, Headline: 27"
(<https://www.facebook.com/business/ads-guide/update/image>).

**No hard cap is enforced.** adspreview.us reports technical maxima of **63,206** (primary
text), **255** (headline) and **200** (description), but no official Meta source confirming
those could be found, so they are third-party figures only. Pass tighter or looser limits per
field via `MetaCopyLimits` and they are what gets applied, including on the models built by
hand (`AdSetCreative` validates against the limits in its pydantic context).

**Length counting**: `len(str)` — Unicode code points. An emoji with a variation selector or
a zero-width-joiner family sequence counts as several characters, and a combining accent as
two, so such copy looks shorter to a human than it is here.

### Campaign formulation (brief + creative)

One command runs both generators over the same input and writes a single draft:

```bash
python -m ads_pilot_engine.formulate --input FILE [--format json|markdown] [--no-llm] \
    [--variants N] [--policy truncate|reject] [--output PATH]
```

- `--input FILE` — the brief input JSON (same schema as `generate_brief`).
- `--format json|markdown` — output shape.
- `--no-llm` — template/rule-based only; no provider key is read.
- `--variants N` — variants per copy field (1–5).
- `--policy truncate|reject` — behaviour on over-long copy.
- `--output PATH` — write to a file instead of stdout.

Output is one JSON object — `{"brief": ..., "creative": ..., "warnings": [...]}` — or a
Markdown document. **Exit codes**: `0` success, `2` invalid input or rejected copy (a
one-line `error: ...` on stderr, no traceback). Draft/export only: no live ads API calls, no
budget moved. Example input: `engine/tests/brief/fixtures/daycare_hub.json` (daycare-hub,
$250/week, goal `minimize_cpa_leads`).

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
