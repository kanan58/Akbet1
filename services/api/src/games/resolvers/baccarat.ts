import type { Rng } from '../fair.js';
import { payoutFor } from './money.js';

export type BaccaratBet = 'player' | 'banker' | 'tie';
export interface Card { rank: number; suit: number } // rank 1-13

const DECKS = 8;
const val = (c: Card): number => (c.rank >= 10 ? 0 : c.rank);
const total = (h: Card[]): number => h.reduce((a, c) => a + val(c), 0) % 10;

function draw(rng: Rng, n: number): Card[] {
  const size = DECKS * 52;
  const shoe = Array.from({ length: size }, (_, i) => i);
  for (let i = 0; i < n; i++) { const j = i + rng.int(size - i); [shoe[i], shoe[j]] = [shoe[j]!, shoe[i]!]; }
  return shoe.slice(0, n).map((x) => ({ rank: (x % 13) + 1, suit: Math.floor(x / 13) % 4 }));
}

/** Standard punto banco third-card rules. */
export function dealBaccarat(rng: Rng) {
  const [p1, b1, p2, b2, p3, b3] = draw(rng, 6) as [Card, Card, Card, Card, Card, Card];
  const player = [p1, p2], banker = [b1, b2];
  const natural = total(player) >= 8 || total(banker) >= 8;
  if (!natural) {
    let playerThird: Card | null = null;
    if (total(player) <= 5) { playerThird = p3; player.push(p3); }
    const bt = total(banker);
    let bankerDraws: boolean;
    if (!playerThird) bankerDraws = bt <= 5;
    else {
      const v = val(playerThird);
      bankerDraws = bt <= 2 || (bt === 3 && v !== 8) || (bt === 4 && v >= 2 && v <= 7) ||
        (bt === 5 && v >= 4 && v <= 7) || (bt === 6 && (v === 6 || v === 7));
    }
    if (bankerDraws) banker.push(b3);
  }
  const pt = total(player), bt = total(banker);
  return { player, banker, playerTotal: pt, bankerTotal: bt, winner: (pt > bt ? 'player' : bt > pt ? 'banker' : 'tie') as BaccaratBet };
}

/** Player 1:1, Banker 0.95:1, Tie 8:1 (player/banker bets push on a tie). */
export function baccaratInit(rng: Rng, bet: BaccaratBet, stake: number) {
  if (!['player', 'banker', 'tie'].includes(bet)) throw new RangeError('bad bet');
  const hand = dealBaccarat(rng);
  let mult100 = 0;
  if (hand.winner === 'tie') mult100 = bet === 'tie' ? 900 : 100;
  else if (hand.winner === bet) mult100 = bet === 'banker' ? 195 : 200;
  return { state: { bet, ...hand, mult100 }, payout: payoutFor(stake, mult100) };
}
