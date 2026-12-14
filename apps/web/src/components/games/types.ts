export interface GameProps {
  amount: number;
  busy: boolean;
  disabled: boolean;
  lang: "en" | "am";
  lastOut: any;
  runBet: (path: string, body: object) => Promise<any>;
  onRoundUpdate?: (roundId: string, bal?: string) => void;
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
