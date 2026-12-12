# ads-pilot — Product Requirements (v2)

Status: DRAFT v2 — pivoted 2026-12-10/11 per Jordan. Primary focus is
now a **campaign formulation assistant** (brief + creative drafting).
The v1 autonomous optimizer (mock adapter, guardrails, rule-based
engine, dashboard) is **deprioritized, not deleted** — it stays in the
repo with full test coverage, and the open questions below are now
answered so it can resume later without re-litigating them.

## 1. What this is now

A **campaign formulation assistant**: given a product/offer
description, it produces (a) a full campaign brief — objective,
audience targeting, budget split across ad sets, bidding strategy —
and (b) ad creative/copy (headlines, descriptions, image/video concept
ideas) for that campaign.

This is a human-in-the-loop drafting tool, not an autonomous-spend
system. Output is a draft for Jordan to review and manually enter into
Ads Manager — nothing in this feature calls a real ads API or moves
budget.

## 2. Target account (resolved — was TBD)

- **Business**: the daycare (repo `dev-woc/daycare-hub`, Hermes profile
  `daycare-hub`) — Jordan's first real target for ads-pilot.
- **Budget**: **$250/week**, confirmed by Jordan, replacing the old
  mock defaults. Derived caps for any config that wants
  daily/monthly: `daily_cap ≈ $35.71` (250/7), `weekly_cap = $250`
  (source of truth), `monthly_cap ≈ $1,083` (250 × 52/12). Weekly is
  the real unit Jordan thinks in — don't silently re-derive a
  different number from "monthly" and treat it as primary.
- **Optimization/formulation goal**: **minimize CPA on qualified leads**
  (cost per tour-request / enrollment-inquiry form submission), **not**
  ROAS — a daycare has no per-click purchase revenue to optimize
  against, only leads. Optionally paired with a minimum lead-volume
  floor so budget isn't driven to near-zero just to chase a lower CPA.
  This replaces the old "maximize ROAS subject to a CPA ceiling"
  default everywhere it appears (optimizer rules, brief-generator
  objective field, dashboard copy).

### Blocker — confirm before anything optimizes against real leads

daycare-hub needs a real "lead submitted" conversion signal (tour
request / enrollment inquiry form -> pixel or server-side event) wired
up before any CPA-based optimization or even brief budget-splitting can
be meaningfully tuned against real performance. Until confirmed:
- Campaign *formulation* (brief + creative drafting) can proceed —
  it doesn't need live conversion data, just the $250/week constraint
  and the CPA-on-leads framing.
- Any future *optimization* against real spend stays blocked on this,
  same as it's blocked on guardrails + Jordan's go-ahead.

Action: confirm with daycare-hub whether a lead-tracking
pixel/conversion event already exists. Tracked as a Linear blocker
issue (see §6).

## 3. v2 scope

In scope:
- **Campaign brief generator**: structured input (product/offer —
  here, daycare enrollment; target customer; the confirmed $250/week
  budget; goal = CPA-on-leads) -> structured output: objective,
  audience targeting (demographics/interests/placements/geo —
  presumably local radius around the daycare), budget split across
  proposed ad sets within the $250/week cap, recommended bidding
  strategy, and the reasoning behind each choice.
- **Ad creative generator**: given the brief, generate multiple
  headline/primary-text/description variants and image/video concept
  briefs per ad set, sized to platform constraints, starting with Meta.
- **Dashboard**: input form (product/offer + budget + goal, defaulting
  to the daycare's confirmed values) -> review screen showing the
  generated brief and creative variants, editable before export; no
  auto-publish.
- **Export**: copy-to-clipboard / downloadable brief (JSON or
  Markdown) a human pastes into Ads Manager. No live API calls.

### Creative copy limits — recommended lengths, not hard caps

The creative generator sizes copy to **recommended** lengths, which are
what Meta shows before it cuts the text off — not platform maximums:

- **Primary text: 125 characters** recommended.
- **Headline: a 27–40 range.** Facebook Feed shows about 27 characters
  before cutting off, Instagram shows 40, Reels up to 55. The flat
  default of 40 is the *top* (loosest) end of that range; 27 is the
  Feed-safe choice, and the generator takes `MetaCopyLimits(headline=27)`
  if the Feed headline is the placement that matters.
- **Description: 25–30** recommended.
- Up to **5 variants** of each per ad.

Sources: <https://lookatyouradcopy.com/meta-ad-character-limits/> (the
source of the flat 125/40/30 defaults and the 5-per-ad figure) and
<https://adspreview.us/guides/facebook-ads-character-limits> (the 27–40
headline range, 25–30 description). Meta's own Ads Guide for a Facebook
Feed image ad gives "Primary Text: 50–150, Headline: 27" —
<https://www.facebook.com/business/ads-guide/update/image>.

**No hard cap is enforced.** adspreview.us reports technical maxima of
**63,206** (primary text), **255** (headline) and **200**
(description), but no official Meta source confirming those could be
found, so they are third-party figures only. The generator applies the
recommended lengths above, overridable per field.

Out of scope for v2 (parked, not cancelled):
- Autonomous budget/bid changes against daycare-hub's real account.
- Google Ads / TikTok Ads adapters.
- Image/video asset generation (concepts only, not rendered creative).
- Multi-account or multi-user support.

v1 artifacts remaining in the repo, untouched unless Jordan revives
that direction: `MockMetaAdapter`, the guardrails module (spend caps,
kill-switch, audit log — PR #6 merged; the unauthenticated kill-switch
control it shipped with was **resolved** in WAY-112 / PR #8, see §6),
and the rule-based optimizer engine. These keep their tests green in
CI; no new optimizer features ship until Jordan says go.

## 4. Open questions — now resolved

1. ~~Which business/ad account?~~ → **daycare-hub**, $250/week.
2. ~~Monthly spend range?~~ → **$250/week** is the real number; derived
   daily/monthly figures above are for config fields that need them,
   weekly stays primary.
3. ~~What does "optimize" mean?~~ → **minimize CPA on qualified leads**,
   with an optional lead-volume floor. Not ROAS.

Remaining open question for v2 specifically:
4. TBD (Jordan): LLM provider/model for brief + creative generation —
   check this profile's env for an existing key before building; ask
   if none is set.

## 5. Guardrails note

Because the v2 formulation feature never touches a live ads API or
real spend, the v1 guardrails (spend caps, kill-switch, audit log) are
**not required** for v2 to ship. They still apply in full, unchanged,
the moment autonomous execution against daycare-hub (or any real
account) is revived. The kill-switch auth gap noted in §6 — the one
prerequisite that was called out before that control is trusted on a
public dashboard — has since been fixed in WAY-112 / PR #8.

## 6. Known issues / blockers tracked in Linear

- **Security — resolved**: PR #6 (dashboard kill-switch) shipped with no
  authentication on the kill-switch control, so anyone who could reach the
  deployed dashboard could flip it, including turning protection *off*.
  Fixed in WAY-112 / PR #8: the toggle now requires
  `DASHBOARD_ADMIN_SECRET`, compared in constant time, failing closed when
  unset; the check runs before any database write and unauthorized callers
  surface an explicit error. Regression tests cover the guard and the
  server action.
- **Blocker**: confirm daycare-hub has (or needs) a lead-submission
  conversion event before CPA-based optimization/formulation tuning
  can use real performance data.

## 7. Stack

Unchanged from v1 house convention:
- **Dashboard**: Next.js on Vercel, Neon (Postgres) for storing drafts.
- **Engine**: Python for the generation logic (prompt construction,
  structured-output parsing/validation with pydantic, platform
  constraint checks e.g. character limits).
- **CI**: GitHub Actions — lint + pytest on every PR, required to pass
  before merge.

---

## Appendix: v1 PRD (autonomous optimizer, deprioritized)

An autonomous ad budget/bid optimization agent, Meta Marketing API
only. Built and merged: mock Meta adapter with fixture campaigns
(WAY-89), guardrails module with spend caps/kill-switch/audit log
(WAY-90), rule-based optimization engine v0 shifting budget by ROAS/CPA
(WAY-91), dashboard — campaign list/audit log/kill-switch UI (WAY-92,
PR #6, merged; its auth gap fixed in WAY-112 / PR #8). Real Meta adapter
behind a feature flag (WAY-93) was backlog when deprioritized — left
as-is, not deleted, for a future revival once Jordan gives the go-ahead
to connect a real account.
