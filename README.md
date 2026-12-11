# ads-pilot

Autonomous ad budget/bid optimization agent. v1 targets the Meta
(Facebook/Instagram) Marketing API, runs in mandatory mock mode until a
real ad account is named and confirmed, and ships daily/total spend
caps, an audit log, and a kill-switch alongside the first optimization
logic — not after it.

See [docs/PRD.md](docs/PRD.md) for full scope, open questions, stack,
and milestones.

Status: repo scaffold (dashboard, engine, CI) in place; no product logic
yet — see Linear project `ads-pilot` (team WAY) for the build queue.

The scaffold makes no Meta API calls.

## Repository layout

- `dashboard/` — Next.js 16 app (Vercel, Root Directory `dashboard`)
- `engine/` — Python package `ads_pilot_engine` (pydantic, pytest, ruff)
- `docs/` — PRD and design docs
- `.github/workflows/` — CI (`ci.yml`)

## Local dev

```bash
# dashboard
cd dashboard && npm ci && npm run dev
npm run lint && npm run typecheck && npm run build

# engine
cd engine && pip install -e ".[dev]"
ruff check . && ruff format --check . && pytest
```

## CI / merge requirements

CI (`.github/workflows/ci.yml`) runs on every PR and on pushes to `main`
with two jobs: `engine` (ruff + pytest) and `dashboard` (lint, typecheck,
build). Making them required is a manual step a repo admin must do: in
GitHub, Settings → Branches → branch protection for `main` → require
status checks to pass → add `engine` and `dashboard`.
