# AKbet launch guide

Read top to bottom. Do not skip section 0.

## 0. Legal gate (before real money)
- [ ] Written confirmation from a licensed Ethiopian gambling lawyer that you may operate, and which products (sports betting, casino games, agents handling cash) are covered.
- [ ] Operating licence in hand. Without it, do not take real money, not even from friends.
- [ ] Terms and privacy text written by your lawyer and put in `apps/web/app/terms/page.tsx`.
- [ ] Tax registration and a plan for paying betting tax.
- [ ] Data protection: check what the law requires for storing email addresses and payment slips.
- [ ] Written agreement with every agent (duties, coin limits, fraud, what happens to missing coins).

## 1. How much traffic to plan for (starting estimates, confirm with the load test)
- 100,000 visitors a day. If 15% arrive in the busiest hour that is 15,000 people. At 10 minutes each, about **2,500 online together**.
- If each taps once every 10 seconds that is about **250 requests a second**, so plan for 3 times that (750).
- Browsing is cached for 10 seconds per server, so most of that load never reaches the database. The database mostly sees bets, deposits and logins.

## 2. Setup
**Hosting:** web on Cloudflare Pages, API on Render (paid plan so it never sleeps), database on Neon, login on Firebase (`akbet-7927c`). Pick the Render and Neon regions closest to Ethiopian users and test the delay from a real Ethiopian phone.

**Neon (Postgres):** pooled string (`-pooler`) as `DATABASE_URL`, direct string as `DIRECT_URL`. Turn on backups / point-in-time restore for your plan. Use a SEPARATE Neon branch or project for staging and previews.
Connections: Render instances x `DB_POOL` (default 10) must stay below the connection limit of your Neon plan.

**Migrations:** run automatically on every API start (`npm run migrate` with `DIRECT_URL`, advisory-locked). Manual run: `cd services/api && DIRECT_URL=... npm run migrate`
(If you ran files 001-005 by hand: `npm run migrate -- --baseline=005_responsible.sql` once. Migration 006 then switches the database to email login.)

**Secrets:** `DATABASE_URL`, `DIRECT_URL`, `ODDS_API_KEY`, `JOB_SECRET`, `SMS_WEBHOOK_SECRET` and the service-account file `firebase-sa.json` go only into Render's environment / Secret Files. Never put them in GitHub.

**API on Render:** see `render.yaml` and `docs/DEPLOY.md`. Set `ALLOWED_ORIGINS` to your exact site origin(s). Use `TRUST_PROXY_HOPS=2` only if the API's DNS record is proxied by Cloudflare.

**Web on Cloudflare Pages:** root directory `apps/web`, output `out`, `NEXT_PUBLIC_*` build variables from `apps/web/.env.example`.

**Firebase:** Email/Password sign-in on (Phone off), authorised domains set, Storage rules deployed, **App Check** on (register the web app with reCAPTCHA v3, then set `APPCHECK_ENFORCE=true` on the API). Restrict the web API key to your domains in Google Cloud Console. Emails: Firebase sends verification and password-reset emails from its own address and has sending limits (check the current Firebase documentation). Before launch customise the templates and set up your own sender domain/SMTP under Authentication > Templates so the emails do not land in spam. Set `REQUIRE_EMAIL_VERIFICATION=true` and keep it that way in production.

**Scheduler:** the two jobs in README section 9.

## 3. Security checklist
- [ ] `APPCHECK_ENFORCE=true`, `ALLOWED_ORIGINS` set to your real domain only (no wildcard in production)
- [ ] `DISABLE_RATE_LIMITS` is NOT set
- [ ] Super admin and sub-admin accounts use long unique passwords and a protected email inbox (turn on 2-step login for that mailbox); email/password is weaker than the old SMS code, so also check Firebase's multi-factor options and consider `ADMIN_IPS` for staff screens
- [ ] Only 1 super admin; sub-admins cannot move coins (already enforced)
- [ ] No service account files in GitHub; GitHub repo private; 2-step login on GitHub, Google, Cloudflare, Render and Neon accounts
- [ ] The Firebase service account has only: Storage Object Admin (slips bucket) and Service Account Token Creator
- [ ] `JOB_SECRET` and `SMS_WEBHOOK_SECRET` are long random values (`openssl rand -hex 32`) and different from each other
- [ ] Neon: strong unique password (rotate it if it was ever shared); staging uses its own branch
- [ ] Dependabot or `npm audit` run before launch
- [ ] Pay for one independent security test (login, wallet, agent flows) before real money

## 4. Monitoring (Render + an uptime service)
- Uptime check on `/ready` every minute, alert by SMS/email/Telegram
- Alerts: 5xx errors above 1% for 5 min, p95 latency above 1.5 s, Neon compute above 75% for 10 min, connections above 80%, disk above 80%
- Budget alerts at 50%, 80%, 100% of your monthly budget (watch the odds feed and email sending)
- Log-based alert on `severity=ERROR`
- In the app, every morning: Admin > Daily > **Check ledger** (must pass) and look at Alerts

## 5. Backups and recovery
- [ ] Restore test BEFORE launch and then monthly: restore a backup to a new instance and check the data
- [ ] Weekly export to Cloud Storage in a second location
- [ ] `db/checks/integrity.sql` returns no rows
- Ledger rows can never be edited or deleted (database trigger). Mistakes are fixed with new entries.

## 6. Load test (staging copy only)
1. Make a second Firebase project + Neon branch + Render service as "staging". Set `DISABLE_RATE_LIMITS=true` there only.
2. Create 20+ test customers (use real inboxes you control, or set `REQUIRE_EMAIL_VERIFICATION=false` on staging) with test coins, and get their Firebase ID tokens (valid 1 hour).
3. `k6 run -e BASE_URL=https://STAGING-API -e TOKENS=tok1,tok2,... loadtest/k6.js`
4. Pass = under 1% errors and p95 under 0.8 s at 2,500 users. If it fails: add Render instances, raise the Neon compute size, or cache time.

## 7. Daily operations
- Morning: ledger check, alerts, agent reconciliation (Admin > Daily). Compare each agent's coins with their bank/Telebirr.
- Weekly: house result per game vs expected edge (Overview). A game far from its RTP over many rounds means investigate.
- Agents: train them to check the real balance before approving; never approve from a screenshot alone.
- Freeze first, investigate second. Every freeze, limit change and result entry is logged with a reason.

## 8. Soft launch plan
1. Week 1: invite only, 5 agents, 100 players. Low limits: `max_bet` 200, `max_payout_per_bet` 5,000, `match_liability_cap` 20,000.
2. Review fraud alerts, reconciliation, support messages daily.
3. Raise limits step by step only when the house result and ledger checks are clean.
4. Grow agents from 5 to 50 over several weeks.

## 9. Known gaps (be honest with yourself)
- Duplicate slip check catches the same image or transaction number, not a re-shot screenshot of the same payment.
- No live (in-play) betting, no Ethiopian domestic league odds unless you add a feed or traders.
- Identity checks (KYC) are not built. Add them if the regulator requires.
- Amharic text is a first draft.
- The API has not been load tested or security tested by me. Treat sections 3 and 6 as required.
