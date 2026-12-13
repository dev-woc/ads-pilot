# ads-pilot dashboard

Next.js 16 (App Router, TypeScript). A server-rendered view of the campaigns, audit log and kill-switch stored in Neon Postgres.

**Read-only except for the kill-switch and campaign formulation:** the only database write the dashboard performs is flipping the single `kill_switch` row via a server action, and that write requires the admin secret (`DASHBOARD_ADMIN_SECRET`). The `/formulate` page (below) spawns the local Python engine to draft a campaign, but it writes nothing to the database, calls no ads API and publishes nothing. There are no API routes, and `campaigns` / `audit_log` are only ever read.

## Environment

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Neon connection string. If unset, the page shows a "Neon not configured" notice and `npm run build` still passes. |
| `DASHBOARD_ADMIN_SECRET` | Required to toggle the kill switch **and** to generate a campaign draft; the admin enters it in the form. If unset or empty, every toggle and every generation is rejected. |
| `ENGINE_PYTHON` | Optional. Interpreter used to run the Python engine for `/formulate`. Defaults to `python3`. |
| `ENGINE_SRC` | Optional. Directory containing the `ads_pilot_engine` package, set as the child's `PYTHONPATH`. Defaults to `<repo>/engine/src`, so a local checkout needs no `pip install`. |
| `ANTHROPIC_API_KEY` | Optional. Passed to the engine **only** when "Use LLM" is checked, so the deterministic `--no-llm` path can never spend credit. Unset means rule-based/template drafts. |

The schema lives in `engine/src/ads_pilot_engine/store/schema.sql` and is applied by the engine (`python -m ads_pilot_engine.store sync`; see the root README).

## Campaign formulation (`/formulate`)

A three-step drafting screen, from the PRD's campaign formulation scope. It is a **human-in-the-loop drafting tool**: every output is a draft for manual entry into Ads Manager.

1. **Form** — product/offer, target customer, weekly budget, goal, an optional minimum weekly leads floor, geo centre/radius/unit, variants per field (1-5) and a "use LLM" checkbox. Defaults to daycare-hub's confirmed values: $250/week, `minimize_cpa_leads`, a 10-mile radius around "Daycare Hub, Springfield" (see `docs/PRD.md` section 2).
2. **Review and edit** — the generated brief and creative variants, editable before export: budgets (derived daily figures recompute), reasoning, audience ages/interests/placements, bidding, every headline/primary-text/description variant, and the concept briefs.
3. **Export** — copy to clipboard or download the draft as **JSON** or **Markdown**. The Markdown matches the engine's own `--format markdown` export byte for byte.

**It never publishes.** There is no "publish", "launch" or "push to Meta" control anywhere on the page, no ads SDK, and the only server call is the generation action.

### How it works, and where it runs

The dashboard does not reimplement generation: the server action writes the validated input to a temporary file and runs the existing engine CLI as a child process (`execFile`, never a shell), with a minimal environment — only `PATH`, `HOME`, `LANG` and `PYTHONPATH`, plus `ANTHROPIC_API_KEY` when the LLM is requested. `DATABASE_URL` and `DASHBOARD_ADMIN_SECRET` are never passed to it.

**The Python engine must be available to the Next.js server process.** It works where the dashboard runs alongside the engine — a local `npm run dev` from a repo checkout, where `ENGINE_SRC` defaults to `<repo>/engine/src`. On **Vercel's Node runtime there is no Python engine installed**, so drafting cannot work there.

Since WAY-164 the page detects this **up front**, per request (`lib/formulation/engine-availability.ts`): when `VERCEL` is set and `ENGINE_PYTHON` is not, or when the engine source directory (`ENGINE_SRC`, default `<repo>/engine/src`) is missing, `/formulate` shows a notice ("Drafting runs only where the Python engine is installed, e.g. a local checkout. See the dashboard README.") and disables "Draft campaign". The form stays viewable and editable, and submitting with Enter is blocked as well. Setting `ENGINE_PYTHON` explicitly is trusted as "available". This is only a UI hint: if generation is attempted anyway, the action still reports `Engine not available: the Python engine must be installed on the server running the dashboard (set ENGINE_PYTHON / ENGINE_SRC)`. Drafting works wherever the Python engine is installed, e.g. a local checkout. The rest of the dashboard is unaffected.

"Use LLM" (the "Use LLM if configured (may spend paid Anthropic credit)" checkbox) is **off by default** (opt-in), because an LLM run can spend paid Anthropic credit.

Requiring `DASHBOARD_ADMIN_SECRET` to generate is deliberate: the action spawns a process and, with "Use LLM" checked, can spend paid Anthropic credit, and the dashboard may be reachable publicly. The secret is checked before validation and before any process starts (the same precedent as the WAY-112 kill-switch fix). For fast feedback the form also checks in the browser before any server call: a blank admin secret shows "Enter the admin secret." under its input, and the field checks mirror the server's validation. These client checks only test that the secret is non-blank. Whether it is correct is decided on the server.

## Run locally

Requires Node >= 20.9.0.

```bash
cd dashboard
npm install
DATABASE_URL=postgres://user:pass@host/db npm run dev   # http://localhost:3000
```

Other scripts:

```bash
npm run lint
npm run typecheck
npm run build
npm run start      # serve the production build
```

## Deploy on Vercel

1. Import the repository in Vercel.
2. Set **Root Directory** to `dashboard`.
3. Framework preset: Next.js (auto-detected). Default build and output settings work.
4. Add the `DATABASE_URL` (Neon connection string) and `DASHBOARD_ADMIN_SECRET` environment variables for the Production/Preview environments.
5. Deploy.

On Vercel (`VERCEL` set, `ENGINE_PYTHON` unset) `/formulate` shows an "engine not available" notice up front and disables "Draft campaign", because the Node runtime has no Python engine (see above). The form is still viewable; drafting works where the Python engine is installed, such as a local checkout. Everything else on the dashboard works normally.

Engaging the kill-switch in the dashboard is picked up by the engine on its next kill-switch check (it re-reads the row on every call and fails closed if the database is unreachable).
