# AWS Console — Frontend

Next.js dashboard for the AWS Console backend: an account/region sidebar and an
aggregated EC2 instance table with start/stop actions.

## Setup

```bash
npm install
echo "NEXT_PUBLIC_API_BASE=http://localhost:8000" > .env.local
npm run dev
```

Open http://localhost:3000 — make sure the backend is running on port 8000 first
(see ../backend/README.md).

## What's here

- `app/page.tsx` — main dashboard: loads accounts + instances, filters by selected account
- `components/Sidebar.tsx` — account list + "add account" form (posts straight to the backend)
- `components/InstanceTable.tsx` — the aggregated instance table with start/stop
- `lib/api.ts` — typed fetch wrapper for the FastAPI backend

## Next steps

- Add polling or a manual "Refresh" cadence for near-real-time state (already wired as a button)
- Add per-instance detail (security groups, subnet, launch time) by extending `InstanceOut` on the backend
- Add auth in front of this dashboard before deploying anywhere shared — right now anyone who can reach it can start/stop instances in every registered account
