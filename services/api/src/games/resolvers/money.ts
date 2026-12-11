/** Multipliers are integers in hundredths (250 = 2.50x). Payout is floored in the house's favour. */
export const payoutFor = (stake: number, mult100: number): number => Math.floor((stake * mult100) / 100);
