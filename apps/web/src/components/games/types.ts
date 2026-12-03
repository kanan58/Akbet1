export interface GameProps {
  amount: number;
  busy: boolean;
  disabled: boolean;
  lang: "en" | "am";
  lastOut: any;
  runBet: (path: string, body: object) => Promise<any>;
  onRoundUpdate?: (roundId: string, bal?: string) => void;
}
