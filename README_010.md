# akbet1: admin / agent / coin system (migration 010)

## Install
API: npm i zod express-async-errors  (firebase-admin, pg, express already present)
Web: firebase already present; uses import.meta.env.VITE_API_URL (Vite). On Next.js use process.env.NEXT_PUBLIC_API_URL.

## Env (Render API)
DATABASE_URL, FIREBASE_SERVICE_ACCOUNT_JSON (single-line JSON), SUPER_ADMIN_EMAIL=keolkanan@gmail.com, ALLOWED_ORIGINS=<your Cloudflare URL>

## Env (Cloudflare Pages)
VITE_API_URL=https://akbet1-1.onrender.com

## Deploy order
1. Back up Neon (branch it). Run db/migrations/010_admin_agent_coin_system.sql in the Neon SQL editor.
   If it errors on a uuid/bigint mismatch, your users.id is not UUID: change the uuid columns to match.
2. Copy services/api/src/* into the API; wire as in app.example.ts (keep your existing CORS/rate limits). Replace GET /wallet with routes/wallet.ts.
3. Copy apps/web/src/admin/* ; render <RoleRouter customerApp={<YourExistingApp/>} /> after login.
4. Sign up keolkanan@gmail.com, VERIFY the email, sign in -> Super Admin dashboard.

## Test cases
- Unverified keolkanan@gmail.com -> 403 "Verify your email", role stays customer.
- Another user cannot become super_admin (middleware demotes any other super_admin to customer).
- Sub-admin: POST/PUT/PATCH/DELETE anywhere -> 403; GET /admin/* -> 403.
- Slots: assigning slot 6 sub_admin or 16 agent -> rejected; two simultaneous creates for one slot -> one wins.
- 20 parallel approvals of the same deposit/coin request -> exactly one succeeds, others 409; balances change once.
- Agent with float < deposit -> 422 and nothing changes.
- 50 parallel customer withdrawals on a 100-coin balance -> total held never exceeds 100; balance never negative.
- Same Idempotency-Key twice on POST /agent/coin-requests -> one row.
- Same payment reference submitted twice (any case) -> 409.
- UPDATE/DELETE on coin_ledger -> exception.
- GET /wallet for a brand-new user -> 200 with balance 0.
