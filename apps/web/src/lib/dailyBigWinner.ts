// "Today's Big Winner" badge data for the game lobby tiles.
//
// DEMO MODE: while USE_DEMO_WINNERS is true the amount is a SAMPLE, generated on the device from today's UTC date + the game slug.
// It is stable all day (same value on every refresh and every phone), changes at 00:00 UTC, and needs no network or backend call.
// The badge always carries a small "demo" tag while this flag is on, so it can never be mistaken for a real payout.
//
// AFTER LAUNCH: set USE_DEMO_WINNERS = false and return real values from `realBigWinner` (e.g. read them from a cached API response).
// While the flag is false and `realBigWinner` returns null, no badge is shown.

export const USE_DEMO_WINNERS = true;

/** Sample range per game slug, in Birr. Amounts are rounded to the nearest 5,000. */
export const DEMO_RANGES: Record<string, [number, number]> = {
  coinflip: [150_000, 250_000],          // about 200,000
  dice: [450_000, 630_000],              // about 540,000
  plinko: [300_000, 900_000],
  mines: [250_000, 800_000],
  crash: [400_000, 1_200_000],
  keno: [200_000, 700_000],
  limbo: [300_000, 950_000],
  hilo: [120_000, 400_000],
  wheel: [200_000, 650_000],
  rps: [60_000, 180_000],
  scratch: [100_000, 500_000],
  tank: [120_000, 420_000],
  towers: [250_000, 750_000],
  roadcross: [150_000, 500_000],
  "multi-hot-5": [200_000, 600_000],
  "foxy-hot-20": [250_000, 900_000],
  three_card_poker: [150_000, 450_000],
  pai_gow_poker: [150_000, 450_000],
};

export type BigWinner = { amount: number; full: string; short: string; demo: boolean };

export const WINNER_LABEL = {
  en: "Today's Big Winner",
  am: "የዛሬ ትልቅ አሸናፊ",
  om: "Injifataa Guddaa Har'aa",
} as const;

/** Today's date in UTC as YYYY-MM-DD. */
export const utcDay = (now: Date = new Date()): string => now.toISOString().slice(0, 10);

function hash32(s: string): number {                // FNV-1a
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
function mulberry32(a: number): () => number {
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const formatBirr = (n: number): string => n.toLocaleString("en-US");
export const shortBirr = (n: number): string => (n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(2)}M` : `${Math.round(n / 1000)}K`);

/** Real data hook for after launch. Return null until it is wired. */
function realBigWinner(_slug: string): number | null { return null; }

export function getBigWinner(slug: string, now: Date = new Date()): BigWinner | null {
  let amount: number | null = null;
  if (USE_DEMO_WINNERS) {
    const r = DEMO_RANGES[slug];
    if (!r) return null;
    const x = mulberry32(hash32(`${utcDay(now)}:${slug}`))();
    amount = Math.round((r[0] + x * (r[1] - r[0])) / 5000) * 5000;
  } else {
    amount = realBigWinner(slug);
  }
  if (!amount || amount <= 0) return null;
  return { amount, full: formatBirr(amount), short: shortBirr(amount), demo: USE_DEMO_WINNERS };
}
