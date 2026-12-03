// Odds provider adapter (The Odds API). To switch provider, replace only this file.
const BASE = "https://api.the-odds-api.com/v4";

export const SPORT_KEYS = (process.env.SPORT_KEYS ??
  "soccer_epl,soccer_uefa_champs_league,soccer_uefa_europa_league,soccer_spain_la_liga,soccer_italy_serie_a,soccer_germany_bundesliga,soccer_france_ligue_one"
).split(",").map((s) => s.trim()).filter(Boolean);

async function get(path: string, params: Record<string, string>) {
  if (!process.env.ODDS_API_KEY) throw new Error("ODDS_API_KEY is not set");
  const url = new URL(BASE + path);
  url.searchParams.set("apiKey", process.env.ODDS_API_KEY);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Odds API error ${r.status} on ${path}`); // never log the URL: it holds the key
  return r.json() as Promise<any[]>;
}

export const fetchOdds = (sport: string) =>
  get(`/sports/${sport}/odds`, { regions: "eu", markets: "h2h,totals", oddsFormat: "decimal" });
export const fetchScores = (sport: string) => get(`/sports/${sport}/scores`, { daysFrom: "3" });
