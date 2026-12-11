# ads-pilot — Product Requirements (v1)

Status: DRAFT — 3 open questions below are TBD (Jordan); defaults are in
place so the agent pool can start building against mock data today.

## 1. What this is

An autonomous ad budget/bid optimization agent. v1 scope is **Meta
(Facebook/Instagram) Marketing API only** — most API-friendly of the
major platforms. Google Ads and TikTok Ads are explicitly out of scope
for v1; the engine should be built so a second platform adapter can be
dropped in later without a rewrite.

No real ad spend moves until: (a) Jordan names a real business/ad
account, (b) the guardrails below are live and tested, and (c) Jordan
explicitly confirms the spend caps for that account. Until then,
**everything runs in mock mode against fixture campaign data.**

## 2. Open questions (TBD — Jordan)

These block only the "go live on a real account" step, not v1 build:

1. TBD (Jordan): Which business or ad account do we target first?
   Default until answered: none — stay in mock mode indefinitely.
2. TBD (Jordan): Rough monthly spend range for that account?
   Default until answered: mock account caps of $50/day, $1,000/month.
3. TBD (Jordan): What should "optimize" mean — ROAS, CPA, reach, something
   else? Default until answered: **maximize ROAS subject to a CPA
   ceiling** (both configurable per campaign).

Answer in #ads-pilot or as a comment on the relevant Linear issue; if
unanswered, the system keeps running against the defaults above.

## 3. v1 scope

In scope:
- Mock Meta Marketing API adapter (fixture campaigns, deterministic
  test data, no network calls to Meta).
- Rule-based optimization engine v0: shift budget toward
  higher-ROAS campaigns / pause or throttle campaigns breaching the
  CPA ceiling, within the configured caps.
- Guardrails module (see §4) — ships alongside the optimizer, not after.
- Dashboard: read-only view of current mock campaigns, the audit log,
  and the kill-switch state/control.
- Real Meta adapter, built behind a feature flag, defaulting OFF.
  Turning it on requires a named real account + confirmed caps.

Out of scope for v1:
- Google Ads / TikTok Ads adapters.
- Any ML/bandit-based bidding — v0 is explicitly simple rule-based logic
  so its behavior is auditable and easy to reason about before anything
  fancier is trusted with real money.
- Multi-account or multi-user support.

## 4. Guardrails (non-negotiable, ship in v1)

These are enforced **in code**, not just documented, and have real test
coverage before any code path touches a live account:

- **Spend caps**: every account config carries a `daily_cap` and
  `total_cap` (currency amount). The optimizer cannot schedule, and the
  execution layer cannot apply, any budget change that would push a
  campaign's spend over either cap. Caps are config, not constants —
  but changing them for a live account requires Jordan's explicit
  confirmation (recorded in the audit log).
  - Mock account default: `daily_cap = $50`, `total_cap = $1,000`.
- **Audit log**: every automated budget or bid change writes an
  append-only record: timestamp, account/campaign id, field changed,
  old value, new value, the rule/reason that triggered it, and
  pass/fail against the guardrail checks. Human-readable in the
  dashboard; never silently overwritten.
- **Kill-switch**: a single control (CLI flag + dashboard button + one
  config value) that immediately halts all automated changes — new
  optimization runs refuse to execute while it's active. It must be
  checked at the top of every execution path, not just the scheduler
  loop, so a stuck job can't bypass it.

No automated code path that can move real budget/bid values ships
without: (1) hitting all three guardrails above, and (2) unit + integration
tests that specifically exercise cap breaches, kill-switch engagement,
and audit log correctness — tested against mock mode first, every time.

## 5. Stack

- **Dashboard**: Next.js on Vercel, Neon (Postgres) for storage — house
  convention, fast to stand up, free tier covers v1.
- **Engine**: Python. Rationale: the guardrails/optimizer logic is
  mostly data transforms and rule evaluation over campaign records —
  Python's ecosystem (pydantic for config/validation, pytest for the
  guardrail test suite) fits that better than hand-rolling the same in
  TypeScript, and it keeps the "thing that can move real money" in one
  language with one test runner. The Next.js dashboard talks to the
  engine's output (Neon tables / a small internal API) rather than
  reimplementing any optimization logic in JS.
- **Data flow (mock mode)**: fixture campaigns (JSON) -> mock Meta
  adapter -> optimization engine v0 -> guardrails check -> audit log
  (Neon) -> dashboard reads Neon directly.
- **CI**: GitHub Actions — lint + pytest on every PR, required to pass
  before merge (agent pool PRs included).

## 6. Milestones (mirrored as Linear issues, team WAY, project ads-pilot)

Priority order matters: guardrails land before the optimizer does,
because the optimizer has nothing safe to plug into without them.

1. Repo scaffold + CI (Next.js app, Python engine package, GitHub
   Actions lint/test workflow).
2. Mock Meta Marketing API adapter with fixture campaigns.
3. Guardrails module (spend caps, kill-switch, audit log) with full
   test coverage — **highest priority after scaffold.**
4. Optimization engine v0 (rule-based budget shifting on ROAS/CPA)
   running against mock data and gated by guardrails.
5. Dashboard: campaign list, audit log view, kill-switch control.
6. Real Meta adapter behind a feature flag (OFF by default) — needs
   Jordan's real account + confirmed caps before flag flips on.

Anything in that list needing a real account, real API credentials, or
a spend decision carries the `needs-jordan` label and waits; everything
else is mock-only and unlabeled, so the agent pool can pick it up and
build in priority order without further sign-off.

## 7. Definition of done for v1

- Mock mode runs end-to-end: fixture campaigns -> optimizer proposes
  changes -> guardrails approve/reject -> audit log records every
  attempt -> dashboard shows campaigns + audit log + working
  kill-switch.
- Guardrail test suite proves: a cap-breaching change is rejected and
  logged as rejected; engaging the kill-switch blocks every execution
  path; every applied change has a corresponding audit log entry.
- Real Meta adapter exists behind a flag but has never been flipped on
  against a live account without Jordan naming the account and
  confirming caps first.
