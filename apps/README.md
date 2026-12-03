
## 9. Sports betting (Phase 4)
- Run `db/migrations/004_sports.sql`.
- Odds provider: The Odds API (the-odds-api.com). Provider code is only in `services/api/src/sports/provider.ts`.
- Env vars on Cloud Run: `ODDS_API_KEY`, `JOB_SECRET` (any long random text), optional `SPORT_KEYS` (comma list, default = 7 big football leagues).
- Two scheduled jobs (Cloud Scheduler) call the API with the secret header:
    gcloud scheduler jobs create http akbet-odds   --schedule="*/15 * * * *" --http-method=POST \
      --uri="https://YOUR-API-URL/jobs/odds"   --headers="x-job-secret=YOUR_SECRET" --location=europe-west1
    gcloud scheduler jobs create http akbet-settle --schedule="*/10 * * * *" --http-method=POST \
      --uri="https://YOUR-API-URL/jobs/settle" --headers="x-job-secret=YOUR_SECRET" --location=europe-west1
  Cloud Run must allow unauthenticated calls (the secret protects these two URLs).
- Credits: each odds refresh costs about 2 credits per league (2 markets). 7 leagues every 15 min is roughly 40,000 credits a month. Check your plan, or change the schedule to hourly.
- House margin: risk_limits key `sports_margin` (percent, default 7). Customer odds are calculated live from fair probabilities, so a margin change applies at once.
- Markets: 1X2, double chance (calculated), total goals 1.5/2.5/3.5. Pre-match only. Bets close 1 minute before kick-off.
- Risk checks on every bet: min/max stake, max legs, max payout per bet, and a payout cap per selection (`match_liability_cap`). Odds older than 90 minutes are not offered.
- Check the maths: `cd services/api && npm run test:sports`
- Admin > Sports: exposure per selection, suspend a match, enter a result by hand, or void a match (refunds all bets).
