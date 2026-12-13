export interface GameProps {
  amount: number;
  busy: boolean;
  disabled: boolean;
  lang: "en" | "am";
  lastOut: any;
  runBet: (path: string, body: object) => Promise<any>;
  onRoundUpdate?: (roundId: string, bal?: string) => void;
  /** Locked one-at-a-time call for the steps of an open round (pick / step / cashout). Resolves to undefined on error. */
  runAction?: (path: string, body: object) => Promise<any>;
  /** An open Tower / Stairs round from GET /games/active, so the page can continue after a reload. */
  resume?: any;
  reloadBalance?: () => void;
  onSettled?: () => void;
}
