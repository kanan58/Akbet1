import type { Rng } from '../fair.js';
import { payoutFor } from './money.js';

export interface Card { rank: number; suit: number } // rank 2-14 (14 = ace)

/** Jacks or Better 9/6, 1 coin, in hundredths of stake. */
export const VP_PAYS: Record<string, number> = {
  royal: 25000, straightFlush: 5000, fourKind: 2500, fullHouse: 900, flush: 600,
  straight: 400, threeKind: 300, twoPair: 200, jacksOrBetter: 100, none: 0,
};

export function evaluate(hand: Card[]): string {
  const ranks = hand.map((c) => c.rank).sort((a, b) => a - b);
  const flush = hand.every((c) => c.suit === hand[0]!.suit);
  const counts = new Map<number, number>();
  ranks.forEach((r) => counts.set(r, (counts.get(r) ?? 0) + 1));
  const groups = [...counts.values()].sort((a, b) => b - a);
  const uniq = counts.size === 5;
  const straight = uniq && (ranks[4]! - ranks[0]! === 4 || ranks.join() === '2,3,4,5,14');
  if (straight && flush) return ranks[0] === 10 ? 'royal' : 'straightFlush';
  if (groups[0] === 4) return 'fourKind';
  if (groups[0] === 3 && groups[1] === 2) return 'fullHouse';
  if (flush) return 'flush';
  if (straight) return 'straight';
  if (groups[0] === 3) return 'threeKind';
  if (groups[0] === 2 && groups[1] === 2) return 'twoPair';
  if (groups[0] === 2) { for (const [r, n] of counts) if (n === 2 && r >= 11) return 'jacksOrBetter'; }
  return 'none';
}

export interface VpState { deck: number[]; hand: Card[] }
const card = (i: number): Card => ({ rank: (i % 13) + 2, suit: Math.floor(i / 13) });

export function vpDeal(rng: Rng) {
  const deck = rng.shuffle(Array.from({ length: 52 }, (_, i) => i));
  return { state: { deck, hand: deck.slice(0, 5).map(card) } as VpState };
}

/** `holds` = 5 booleans. Replacements come from the already-fixed deck order, so the deal decided the outcome. */
export function vpDraw(s: VpState, holds: boolean[], stake: number) {
  if (holds.length !== 5 || holds.some((h) => typeof h !== 'boolean')) throw new RangeError('holds must be 5 booleans');
  let next = 5;
  const hand = s.hand.map((c, i) => (holds[i] ? c : card(s.deck[next++]!)));
  const result = evaluate(hand);
  return { state: { ...s, hand, result }, payout: payoutFor(stake, VP_PAYS[result]!) };
}

/** Never send the deck to the client while the round is open. */
export const vpPublic = (s: VpState) => ({ hand: s.hand });
