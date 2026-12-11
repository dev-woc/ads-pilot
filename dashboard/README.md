# ads-pilot dashboard

Minimal Next.js 16 (App Router, TypeScript) scaffold. Mock mode only: no data fetching, no external services, no environment variables.

## Run locally

Requires Node >= 20.9.0.

```bash
cd dashboard
npm install
npm run dev        # http://localhost:3000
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
4. Deploy. No environment variables are required.
