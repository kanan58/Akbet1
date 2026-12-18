export interface GameProps {
  amount: number;
  busy: boolean;
  disabled: boolean;
  lang: "en" | "am";
  lastOut: any;
  runBet: (path: string, body: object) => Promise<any>;
  onRoundUpdate?: (roundId: string, bal?: string) => void;
  /** Multi-step games (the poker games): POST one step of an open round (play / fold / set). Sends exactly the body it is given. */
  runAction?: (path: string, body: object) => Promise<any>;
  /** The open round of this game from GET /games/active, so a reload or a lost connection can continue the hand. */
  resume?: any;
  /** Called once a hand is settled, so the hub can refresh the recent-rounds list. */
  onSettled?: () => void;
  /** Games with their own quick-stake buttons (Plinko): the wallet balance and the hub's stake setter. */
  balance?: string | number | null;
  onSelectStake?: (v: number) => void;
}

// ---- Tank (server views: services/api/src/games/arcade.ts tankOpenView / tankSettle) ----
export interface TankStepView { stage: number; win: boolean }
export interface TankNextView { stage: number; surviveChance: number; multiplier: number }
/** Open round, as returned by /games/tank/start, /advance (while the round goes on) and /games/active. */
export interface TankRoundView {
  roundId: string;
  game: "tank";
  status: "open";
  bet: number;
  stage: number;            // stages cleared so far (0 - 15)
  stages: number;           // 15
  multiplier: number;       // current cash-out multiplier, 0 before the first stage
  canCashout: boolean;
  next: TankNextView | null;
  steps: TankStepView[];
  seedHash: string;
  balance?: string | number;
}
/** Finished round: a loss, a cash-out, all 15 stages cleared ("clear"), the max win reached ("cap") or an abandoned round ("expired"). */
export interface TankResult {
  roundId: string;
  game: "tank";
  status: "won" | "lost" | "push";
  won: boolean;
  push: boolean;
  bet: number;
  payout: number;
  multiplier: number;
  stages: number;
  end: "loss" | "cashout" | "clear" | "cap" | "expired";
  steps: TankStepView[];
  proof?: { seedHash?: string; rtpUsed?: number } & Record<string, unknown>;
  balance?: string | number;
}
/** One row of GET /games/tank/config. */
export interface TankLadderRow { stage: number; surviveChance: number; clearChance: number; multiplier: number }

// ---- Road Cross (server views: services/api/src/games/roadCross.ts roadOpenView / roadCrossPlay settlement) ----
export type RoadRisk = "easy" | "medium" | "hard" | "hardcore";
export interface RoadStepView { lane: number; win: boolean }
export interface RoadNextView { lane: number; surviveChance: number; multiplier: number }
/** Open round, as returned by /games/roadcross/start, /advance (while the round goes on) and /games/active. */
export interface RoadRoundView {
  roundId: string;
  game: "roadcross";
  status: "open";
  bet: number;
  risk: RoadRisk;
  lane: number;             // lanes cleared so far (0 - 20)
  lanes: number;            // 20
  multiplier: number;       // current cash-out multiplier, 0 before the first lane
  canCashout: boolean;
  next: RoadNextView | null;
  steps: RoadStepView[];
  seedHash: string;
  balance?: string | number;
}
/** Finished round: a hit ("loss"), a cash-out, all 20 lanes cleared ("clear"), the max win reached ("cap") or an abandoned round ("expired"). */
export interface RoadResult {
  roundId: string;
  game: "roadcross";
  status: "won" | "lost" | "push";
  won: boolean;
  push: boolean;
  bet: number;
  payout: number;
  multiplier: number;
  cleared: number;
  risk: RoadRisk;
  end: "loss" | "cashout" | "clear" | "cap" | "expired";
  steps: RoadStepView[];
  proof?: { seedHash?: string; rtpUsed?: number } & Record<string, unknown>;
  balance?: string | number;
}
/** One row of GET /games/roadcross/config (ladders[risk]). */
export interface RoadLadderRow { lane: number; surviveChance: number; clearChance: number; multiplier: number }

// ---- Balloon (server views: services/api/src/games/balloon.ts balloonOpenView / balloonPlay settlement) ----
export type BalloonRisk = "low" | "medium" | "high";
export interface BalloonNextView { pump: number; popChance: number; multiplier: number }
/** Open round, as returned by /games/balloon/start, /pump (while the balloon holds) and /games/active. */
export interface BalloonRoundView {
  roundId: string;
  game: "balloon";
  status: "open";
  bet: number;
  risk: BalloonRisk;
  pumps: number;            // pumps survived so far
  maxPumps: number;         // 40 low / 30 medium / 20 high
  multiplier: number;       // current cash-out multiplier, 0 before the first pump
  canCashout: boolean;
  next: BalloonNextView | null;
  seedHash: string;
  balance?: string | number;
}
/** Finished round: a pop, a cash-out, a full balloon ("clear"), the max win reached ("cap") or an abandoned round ("expired"). */
export interface BalloonResult {
  roundId: string;
  game: "balloon";
  status: "won" | "lost" | "push";
  won: boolean;
  push: boolean;
  bet: number;
  payout: number;
  multiplier: number;
  pumps: number;
  risk: BalloonRisk;
  end: "pop" | "cashout" | "clear" | "cap" | "expired";
  popAt?: number;           // the pump that popped it (only after a pop)
  proof?: { seedHash?: string; rtpUsed?: number } & Record<string, unknown>;
  balance?: string | number;
}
/** One row of GET /games/balloon/config (ladders[risk]). */
export interface BalloonLadderRow { pump: number; multiplier: number; popChance: number; clearChance: number }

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
