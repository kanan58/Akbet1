
## 9. Sports betting (Phase 4)
- Run `db/migrations/004_sports.sql`.
- Odds provider: The Odds API (the-odds-api.com). Provider code is only in `services/api/src/sports/provider.ts`.
- Env vars on Render: `ODDS_API_KEY`, `JOB_SECRET` (any long random text), optional `SPORT_KEYS` (comma list, default = 7 big football leagues).
- Two scheduled jobs call the API with the secret header (use Render Cron Jobs, cron-job.org or a scheduled GitHub Action):
    POST https://YOUR-API-URL/jobs/odds     every 15 minutes   header x-job-secret: YOUR_SECRET
    POST https://YOUR-API-URL/jobs/settle   every 10 minutes   header x-job-secret: YOUR_SECRET
  The URLs are public; the secret protects them (they answer 401 without it). Keep the secret in the scheduler's secret store, not in Git.
- Credits: each odds refresh costs about 2 credits per league (2 markets). 7 leagues every 15 min is roughly 40,000 credits a month. Check your plan, or change the schedule to hourly.
- House margin: risk_limits key `sports_margin` (percent, default 7). Customer odds are calculated live from fair probabilities, so a margin change applies at once.
- Markets: 1X2, double chance (calculated), total goals 1.5/2.5/3.5. Pre-match only. Bets close 1 minute before kick-off.
- Risk checks on every bet: min/max stake, max legs, max payout per bet, and a payout cap per selection (`match_liability_cap`). Odds older than 90 minutes are not offered.
- Check the maths: `cd services/api && npm run test:sports`
- Admin > Sports: exposure per selection, suspend a match, enter a result by hand, or void a match (refunds all bets).
