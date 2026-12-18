# Deploy: Cloudflare Pages (web) + Render (API) + Neon (DB) + Firebase Auth (akbet-7927c)

## 1. Neon
- Copy two connection strings from the Neon dashboard (Connect > turn "Connection pooling" on/off):
  - pooled (host has `-pooler`) -> Render `DATABASE_URL`
  - direct (no `-pooler`) -> Render `DIRECT_URL`
- Both must end in `?sslmode=require`. Never put them in Git.

## 2. Render (API, `render.yaml`)
1. New > Blueprint > pick this repo. Fill the `sync: false` variables.
2. Environment > Secret Files > add `firebase-sa.json` (service-account key of akbet-7927c). It is mounted at `/etc/secrets/firebase-sa.json`.
   (Alternative: env var `FIREBASE_SERVICE_ACCOUNT_JSON` holding the whole JSON.)
3. `ALLOWED_ORIGINS` = the exact Cloudflare origin(s), e.g. `https://akbet.example.com,https://akbet.pages.dev`.
4. Check: `https://<service>.onrender.com/health` -> `{"ok":true,"mode":"production"}`; `/ready` -> `{"ok":true}` (database reachable).
   Logs must show `Firebase Admin initialised ... akbet-7927c` and `database is up to date`.

### Render service checklist (no secrets here)
- **Repository / branch:** the service must be connected to `kanan58/Akbet1` (branch `main` once this work is merged). A service pointing at another repository (for example `kanan58/akbet`) never receives these changes.
- **Docker service** (`services/api/Dockerfile`): Root Directory `services/api`, Dockerfile Path `./Dockerfile`, Health Check Path `/health`. The Docker image runs `node dist/index.js` and does **not** run migrations, so apply `db/migrations/*.sql` (including `030_support_chat.sql`) with `DIRECT_URL` set, e.g. `DIRECT_URL=... npm run migrate` from `services/api`, or use the Blueprint above, whose start command migrates on every start.
- **Environment variables to set on Render:** `DIRECT_URL` (Neon direct, no `-pooler`), `JOB_SECRET`, `ODDS_API_KEY`, and the Firebase service account (Secret File `firebase-sa.json` with `GOOGLE_APPLICATION_CREDENTIALS=/etc/secrets/firebase-sa.json`, or `FIREBASE_SERVICE_ACCOUNT_JSON`). Missing ones only log a startup warning.
- **Telegram:** `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_WEBHOOK_SECRET` (A-Z a-z 0-9 _ - only). `PUBLIC_API_URL` is optional on Render (`RENDER_EXTERNAL_URL` is used). The webhook is registered on every start at `/telegram/webhook` and also answered at `/api/telegram/webhook`, always with the `secret_token` check.
- **Reading the `Telegram setWebhook` log line:** `status:401` means Telegram rejected `TELEGRAM_BOT_TOKEN` (wrong, revoked, or another bot). The log line carries an `action` field with the fix. The API keeps running; only Telegram sign-up is affected.

## 3. Cloudflare Pages (web, static export)
- Create project from Git. Root directory `apps/web`. Build command `npm install && npm run build`. Output directory `out`.
- Variables (BUILD variables, Production AND Preview): see `apps/web/.env.example`. `NODE_VERSION=22`.
- NEXT_PUBLIC_* values are baked in at build time: after changing one, trigger a new deployment.
- Custom domain for the site: Pages > Custom domains. For the API you may keep the `onrender.com` URL (simplest) or add a DNS record
  `api.<domain>` -> Render CNAME. If you proxy that record (orange cloud) set `TRUST_PROXY_HOPS=2` on Render; DNS-only (grey) keeps it at 1.

## 4. Firebase console (project akbet-7927c)
- Authentication > Sign-in method: Email/Password ON.
- Authentication > Settings > Authorized domains: add `<project>.pages.dev` and your custom domain.
- Google Cloud Console > APIs & Services > Credentials > the Browser key: if it has website restrictions, add
  `https://<project>.pages.dev/*` and `https://<custom-domain>/*`; API restrictions must include Identity Toolkit API
  and Token Service API (and Firebase Installations / App Check APIs if used).
- If you turn on App Check enforcement for Authentication, set `NEXT_PUBLIC_RECAPTCHA_SITE_KEY` and register the domains for reCAPTCHA v3 first.

## 5. Reading the login error
| Message starts with | Meaning |
|---|---|
| "No connection. Check your internet..." | the browser says the device is offline (`navigator.onLine === false`) |
| "Your browser or network is blocking Google sign-in servers" | `identitytoolkit.googleapis.com` is unreachable (ad-blocker, VPN, DNS, firewall) |
| "Sign-in service ... could not be reached" | Google is reachable but Firebase calls still fail: check API-key restrictions / App Check |
| "Firebase rejected this site's configuration" | wrong or restricted API key, unauthorised domain: the text lists project, authDomain and site |
| "...game server (API)..." + `(API: <url> · HTTP <status> · site: <origin>)` | the Render API: sleeping, wrong URL, 5xx |
| "...refused this website (CORS)" | add the site origin shown to `ALLOWED_ORIGINS` and redeploy the API |
| "NEXT_PUBLIC_API_URL ..." | missing / localhost / http URL baked into the build |
