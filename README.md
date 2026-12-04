# AKbet

## Deployment overview
- **Web** (`apps/web`): Next.js static export on **Cloudflare Pages** (output folder `out`).
- **API** (`services/api`): Express on **Render** (`render.yaml`). Migrations `db/migrations/*.sql` run on every start with `DIRECT_URL`.
- **Database:** **Neon** PostgreSQL. `DATABASE_URL` = pooled string (host has `-pooler`), `DIRECT_URL` = direct string.
- **Login and file storage:** **Firebase** project `akbet-7927c` (Email/Password).
- Step-by-step: `docs/DEPLOY.md`. Variable names: `.env.example`, `apps/web/.env.example`, `services/api/.env.example`.
- Secrets (database URLs, service-account key, webhook and job secrets) live only in the Render and Cloudflare dashboards, never in Git.

## 1. Firebase (project: akbet-7927c)
In Firebase Console: Authentication > Sign-in method > enable **Email/Password** (leave Phone off).
Add your Cloudflare domains (`<project>.pages.dev` and your custom domain) under Authentication > Settings > Authorized domains.
Restrict the web API key to those domains in Google Cloud Console.

## 2. Database
Create a Neon project. Migrations run automatically when the API starts (`npm run migrate` uses `DIRECT_URL`).
After the first start, add the first super admin:
    insert into users(email, role, full_name) values ('you@example.com','super_admin','Owner');
(use lower-case. Then register in the app with that exact email and confirm it from the email we send; you become the super admin.)

## 3. API (services/api)
    npm install
    cp .env.example .env         # fill DATABASE_URL, DIRECT_URL, GOOGLE_CLOUD_PROJECT=akbet-7927c, ALLOWED_ORIGINS
    npm run migrate
    npm run dev
Deploy: Render Blueprint from `render.yaml` (see `docs/DEPLOY.md`).

## 4. Web (apps/web)
    cp .env.example .env.local   # put your API URL and Firebase web config
    npm install
    npm run dev
Firebase config comes only from `NEXT_PUBLIC_FIREBASE_*` variables (see `apps/web/src/lib/firebase.ts`); there are no built-in defaults.

## 5. Deploy the web on Cloudflare Pages (from GitHub)
1. Cloudflare > Workers & Pages > Create > Pages > connect this GitHub repo (branch `main`).
2. Root directory `apps/web`, build command `npm install && npm run build`, output directory `out`.
3. Add the `NEXT_PUBLIC_*` variables from `apps/web/.env.example` as BUILD variables (Production and Preview), plus `NODE_VERSION=22`.
4. Deploy, then add the Pages domain to Firebase Authorized domains and to the API's `ALLOWED_ORIGINS` on Render.
`NEXT_PUBLIC_*` values are baked in at build time: after changing one, redeploy.

## 6. Games (Phase 1b)
- Run `db/migrations/002_games.sql` after 001.
- Games: dice, coinflip, wheel, plinko, crash, mines. All use the fixed RTP in `game_settings` (default 85).
- Check the math any time: `cd services/api && npm run sim`
- Test page: `/games` on the web app (customer accounts only).
- TEST ONLY: give a test customer coins in a test database:
    update wallets set balance = 10000 where user_id = (select id from users where email = 'test@example.com');

## 7. Payments (Phase 2)
- Run `db/migrations/003_payments.sql`.
- Deploy Storage rules: `firebase deploy --only storage` (customers can upload only to their own folder, images under 5 MB, nobody can read from the app).
- In Firebase Console > Storage: click "Get started" first to create the bucket.
- The Firebase service account (Render Secret File `firebase-sa.json`) needs two roles: **Storage Object Admin** (read slips) and **Service Account Token Creator** (signs the 10-minute slip links for agents).
- Optional env var: `STORAGE_BUCKET` (default `<GOOGLE_CLOUD_PROJECT>.firebasestorage.app`).
- Pages: `/wallet` (customer), `/agent` (agent). Create an agent with POST /admin/agents, then issue coins with POST /admin/issue-coins.
- API for monitoring: GET /ops/alerts, POST /ops/alerts/:id/resolve, GET /ops/reconciliation?day=YYYY-MM-DD (sub-admins and super admin).

### How money moves
- Deposit approved: coins agent -> customer (ledger type deposit).
- Withdrawal requested: coins held from the customer. Agent taps "I paid": held coins go to the agent. Rejected or cancelled: coins go back to the customer.
- Rules (change in the risk_limits table): min/max deposit, min withdrawal, daily withdrawal limit, and a turnover rule (bet at least 1x your deposits before withdrawing).
- Same slip image or transaction number used twice -> blocked, and an alert appears for sub-admins.

## 8. Dashboards (Phase 3)
- `/` login (English / Amharic toggle) sends each person to the right place by role:
  customer -> `/home` (balance, games, bottom navigation), agent -> `/agent`, admins -> `/admin`.
- `/admin` (super admin): Overview (customers, coins, house profit per game today and 7 days), Agents (create agents and sub-admins, freeze), Coins (issue to agents), Games (RTP, show RTP, bet limits), Risk (house limits), Alerts, Users, Daily reconciliation.
- Sub-admins see Overview, Agents (freeze only), Alerts, Users, Daily.
- Amharic text is a first draft. Have a native speaker review `DICT.am` in `apps/web/src/ui.tsx`.

## 10. Launch readiness (Phase 5)
Read `docs/LAUNCH.md` first. In short:
- API now has CORS (set `ALLOWED_ORIGINS`), App Check, per-user rate limits, request logging, `/ready` health check, graceful shutdown, and a 10-second cache for browsing odds.
- Responsible play: 18+ confirmation, daily deposit limit (raising waits 24 h), self-exclusion that cannot be shortened. Run `db/migrations/005_responsible.sql`. Customers must tick the 18+ box on the home screen before betting or depositing.
- `npm run migrate` applies the SQL files in order (see docs/LAUNCH.md section 2).
- Admin > Daily > "Check ledger" confirms every wallet matches the ledger.
- `.github/workflows/ci.yml` type-checks, tests and builds on every push, and deploys the API from main.
- `loadtest/k6.js` simulates 2,500 people online.
- First time only: `npm install` in services/api and apps/web, then commit the `package-lock.json` files that appear.

## 11. Email/password sign-in (replaces phone OTP)
Run `db/migrations/006_email_auth.sql` (adds `users.email`, makes `phone` optional). Old rows are untouched.

**How it works**
- People register and log in with email + password (Firebase Email/Password). Password reset and "resend verification" are on the login screen. English and Amharic.
- A customer can use the site once their email is verified. Registering never creates a database row until the email is verified.
- Agents and sub-admins: the super admin creates them in Admin > Agents with their email. The person registers with exactly that email, confirms it, and is linked to the prepared row (role and wallet kept).
- **Staff always need a verified email.** Otherwise anyone could register with an agent's address and take over the account.
- After sign-in each role goes to its own screen: customer `/home`, agent `/agent`, admins `/admin`.

**New environment variables** (all existing names are unchanged)
| Name | Where | Default | Meaning |
|---|---|---|---|
| `REQUIRE_EMAIL_VERIFICATION` | API (Render) | `true` | `false` lets unverified CUSTOMERS in. Use on a staging copy only. Staff are never exempt. |
| `NEXT_PUBLIC_APP_MODE` | Web (Cloudflare Pages) | empty | `staging` shows a "TEST MODE - play money only" banner on every page. |

`NEXT_PUBLIC_APP_MODE=staging` is only a visible label. Real protection for a test site is a separate Firebase/Google Cloud project and database with no real agents or bank accounts.

**Moving an existing project from phone login**
1. Run migration 006. Firebase Console: enable Email/Password.
2. Super admin: `update users set email = 'you@example.com' where role = 'super_admin';` then register with that email in the app and confirm it. You are linked to the same account.
3. Agents, sub-admins and customers who had a phone number: Admin > Agents (or Users) > **Set email**, then they register with that email. This keeps their coins. Do this BEFORE they register by themselves; if they already made a new account with that email, the old account must be merged by hand.
4. Phone OTP code, reCAPTCHA phone verifier and SMS are gone. `NEXT_PUBLIC_RECAPTCHA_SITE_KEY` is still used, but only for App Check.

**Tests:** `npm run test:auth` in `services/api` (verification rules) and in `apps/web` (messages and input checks).
