export interface GameProps {
  amount: number;
  busy: boolean;
  disabled: boolean;
  lang: "en" | "am";
  lastOut: any;
  runBet: (path: string, body: object) => Promise<any>;
  onRoundUpdate?: (roundId: string, bal?: string) => void;
}

// ---------- Keno ----------
export type Lang = "en" | "am";

/** Board and limits of the server's Keno (GET /games/keno/odds returns the same numbers). */
export const KENO_POOL = 40;
export const KENO_MAX_PICKS = 10;
/** Risk ids as the server knows them, in the order the buttons are shown. */
export const KENO_RISKS = ["low", "classic", "high"] as const;
export type KenoRisk = (typeof KENO_RISKS)[number];
export const KENO_DEFAULT_RISK: KenoRisk = "classic";

/** Quick bet chips. The hub shows them above every game and owns the stake. */
export const QUICK_BETS = [10, 50, 100, 500] as const;

/** One line of the payout ladder: what `hits` matches pay and how likely they are (percent). */
export interface KenoRow { hits: number; multiplier: number; chance: number }

/** The finished round as POST /games/keno returns it (20 numbers drawn when a risk level is sent). */
export interface KenoRound {
  roundId: string;
  game: "keno";
  bet: number;
  payout: number;
  multiplier: number;
  status: string;
  picks: number[];
  risk?: KenoRisk;
  drawn: number[];
  hits: number[];
  hitCount: number;
  proof?: { seedHash?: string; seed?: string; hmac?: string; rtpUsed?: number };
}

/** English / Amharic labels for the Keno screen. */
export const KENO_LABELS: Record<Lang, {
  name: string; spots: string; risk: string; low: string; classic: string; high: string; quick: string; clear: string; draw: string; drawing: string;
  hint: string; ladder: string; hitsWord: string; matched: string; won: string; noWin: string; push: string; back: string; maxPicks: string; pickFirst: string;
  fair: string; roundId: string; seedHash: string; seed: string; hmac: string; legendPick: string; legendDrawn: string; legendHit: string;
}> = {
  en: {
    name: "Keno", spots: "Spots", risk: "Risk", low: "Low", classic: "Classic", high: "High", quick: "Quick Pick", clear: "Clear", draw: "Bet / Draw", drawing: "Drawing...",
    hint: "Pick 1 to 10 numbers, then draw. 20 of 40 numbers are drawn.", ladder: "Payout ladder", hitsWord: "hits", matched: "matched", won: "You won", noWin: "No win this time",
    push: "Break-even (1.00x)", back: "Returned", maxPicks: "Maximum 10 numbers", pickFirst: "Pick at least one number",
    fair: "Fairness details", roundId: "Round ID", seedHash: "Seed hash", seed: "Revealed seed", hmac: "HMAC",
    legendPick: "Your pick", legendDrawn: "Drawn", legendHit: "Match",
  },
  am: {
    name: "ኬኖ", spots: "ምርጫ", risk: "አደጋ", low: "ዝቅተኛ", classic: "መደበኛ", high: "ከፍተኛ", quick: "በአጋጣሚ ምረጥ", clear: "አጽዳ", draw: "ተወራረድ / አውጣ", drawing: "በመውጣት ላይ...",
    hint: "ከ1 እስከ 10 ቁጥሮችን ይምረጡ፣ ከዚያ ያውጡ። ከ40 ቁጥሮች 20 ይወጣሉ።", ladder: "የክፍያ ደረጃ", hitsWord: "ተመሳሳይ", matched: "ተመሳስለዋል", won: "አሸንፈዋል", noWin: "በዚህ ጊዜ አላሸነፉም",
    push: "እኩል ተመላሽ (1.00x)", back: "ተመልሷል", maxPicks: "ቢበዛ 10 ቁጥሮች", pickFirst: "ቢያንስ አንድ ቁጥር ይምረጡ",
    fair: "የፍትሃዊነት ዝርዝር", roundId: "የዙር መለያ", seedHash: "የዘር ሃሽ", seed: "የተገለጠ ዘር", hmac: "HMAC",
    legendPick: "የእርስዎ ምርጫ", legendDrawn: "የወጣ", legendHit: "ተመሳሳይ",
  },
};
