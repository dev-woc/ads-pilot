# ads-pilot dashboard

Next.js 16 (App Router, TypeScript). A server-rendered view of the campaigns, audit log and kill-switch stored in Neon Postgres.

**Read-only except for the kill-switch:** the only write the dashboard performs is flipping the single `kill_switch` row via a server action, and that write requires the admin secret (`DASHBOARD_ADMIN_SECRET`). There are no API routes, and `campaigns` / `audit_log` are only ever read.

## Environment

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Neon connection string. If unset, the page shows a "Neon not configured" notice and `npm run build` still passes. |
| `DASHBOARD_ADMIN_SECRET` | Required to toggle the kill switch; the admin enters it in the form. If unset or empty, every toggle is rejected. |

The schema lives in `engine/src/ads_pilot_engine/store/schema.sql` and is applied by the engine (`python -m ads_pilot_engine.store sync`; see the root README).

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

Engaging the kill-switch in the dashboard is picked up by the engine on its next kill-switch check (it re-reads the row on every call and fails closed if the database is unreachable).
