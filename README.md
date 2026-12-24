# CivicPulse

CivicPulse is a civic problem intelligence web application where multiple citizen complaints about the same real-world problem are merged into one trackable issue.

Demo city: **Kolhapur, Maharashtra** (`lat: 16.705`, `lng: 74.243`).

## First-Time Setup (Supabase + Express)

1. Copy `.env.example` to `.env` and fill in your Supabase credentials:
   - `SUPABASE_URL`
   - `SUPABASE_PUBLISHABLE_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` (server-only; never exposed to the browser)
   - `SUPABASE_BUCKET` (optional; falls back to local `uploads/` if unset)
   - `SUPABASE_DB_URL` (Session pooler PostgreSQL URI — used **only** by setup scripts)
   - `OFFICER_SIGNUP_CODE` (optional; enables `officer` role self-registration when set; leave empty to disable)
   - `ALLOW_OPEN_ROLE_SIGNUP` (optional, **demos only**; when set to exactly `true`, any visitor can register as `citizen`, `officer`, or `admin` without an access code — **never enable in production**)
2. Install dependencies:
   ```powershell
   npm install --legacy-peer-deps
   ```
3. Run preflight, create the idempotent schema, and migrate `data/civicpulse.json`:
   ```powershell
   npm run setup:supabase
   ```
4. Verify authentication, clustering, affected-once confirmations, roles, and migrated data:
   ```powershell
   npm run verify:supabase
   ```
5. Start the application:
   ```powershell
   npm run dev
   ```
   The app and API run at `http://localhost:3000` (with API compatibility also exposed on `http://localhost:8000/api` when port 8000 is free).

## Demo Accounts (seeded by `npm run migrate:supabase`)

- `citizen@demo.com` (role: `citizen`)
- `officer@demo.com` (role: `officer`)
- `admin@demo.com` (role: `admin`)

Default demo-only password: `CivicPulseDemo!2026` (override via `CIVICPULSE_DEMO_PASSWORD`).

## Useful Commands

- `npm run lint` — TypeScript check (`tsc --noEmit`)
- `npm run build` — Production Vite bundle
- `npx tsx --test tests/*.test.ts` — Mocked unit tests (no live Supabase calls)
- `npm run preflight` — Check env vars, Auth API, Postgres URI, Storage bucket, and ports
- `npm run db:setup` — Execute `supabase/schema.sql` inside a transaction
- `npm run migrate:supabase` — Idempotent upsert from `data/civicpulse.json` into Supabase
- `npm run verify:supabase` — End-to-end verification against Supabase on a spare port

## Known Gaps / Serverless Notes

- **In-memory rate limiting:** `express-rate-limit` stores counters in process memory. On Vercel serverless functions, limits are per warm instance and are not shared reliably across concurrent instances or cold starts.
- **Request body size:** Vercel limits serverless request bodies to ~4.5 MB. CivicPulse keeps its existing limits of up to 2 photos of 2 MB each (4 MB total); larger payloads rejected by the platform return HTTP 413 with a consistent message.

