// Exact money math for the agent coin cycle. No imports and no floating point: every amount is handled as a whole number
// of cents (BigInt), so 5% of any deposit is exact and always rounds the same way as PostgreSQL's round(x, 2).

export const COMMISSION_RATE = "0.0500";           // 5%, stored with every increment
export const DEFAULT_CYCLE_TARGET = "50000.00";    // coins a cycle must reach to lock the agent
export const DEFAULT_WARNING_AT = "40000.00";      // coins at which the warning is raised

const NUMBER_TOLERANCE = 1e-6;

/** "1234.5" / "1234.50" / 1234.5 -> 123450n. Rejects negatives, NaN, more than 2 decimals, or more than 12 whole digits. */
export function toCents(value: string | number): bigint {
  let s: string;
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) throw new Error("Invalid money amount: " + String(value));
    const c = Math.round(value * 100);
    if (Math.abs(value * 100 - c) > NUMBER_TOLERANCE) throw new Error("Money amount has more than 2 decimals: " + String(value));
    s = `${Math.floor(c / 100)}.${String(c % 100).padStart(2, "0")}`;
  } else {
    s = String(value).trim();
  }
  const m = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) throw new Error("Invalid money amount: " + String(value));
  return BigInt(m[1]) * 100n + BigInt((m[2] ?? "").padEnd(2, "0") || "0");
}

/** 123450n -> "1234.50" */
export function fromCents(cents: bigint): string {
  const neg = cents < 0n;
  const a = neg ? -cents : cents;
  const s = `${a / 100n}.${(a % 100n).toString().padStart(2, "0")}`;
  return neg ? "-" + s : s;
}

/** 5% of a deposit, rounded half up to the cent: (cents * 5 + 50) / 100. Equal to round(amount * 0.0500, 2) in PostgreSQL. */
export function incrementCents(depositCents: bigint): bigint {
  return (depositCents * 5n + 50n) / 100n;
}

export function computeIncrement(deposit: string | number): string {
  return fromCents(incrementCents(toCents(deposit)));
}

export interface CycleStepInput {
  before: string;           // cycle total before this deposit
  increment: string;        // the 5% increment of this deposit
  target: string;           // 50,000.00
  warningAt: string;        // 40,000.00
  alertAlreadyOn: boolean;  // the 40,000 warning was already raised in this cycle
  alreadyLocked: boolean;   // the cycle is already locked
}

export interface CycleStep {
  before: string;
  increment: string;
  after: string;
  remaining: string;        // target - after, never below 0
  overflow: string;         // after - target, never below 0
  alertNow: boolean;        // raise the 40,000 warning now (first time in this cycle)
  lockNow: boolean;         // lock the agent now (cycle reached the target)
}

/** The whole cycle rule in one pure function. A locked cycle never accepts another increment. */
export function stepCycle(p: CycleStepInput): CycleStep {
  if (p.alreadyLocked) throw new Error("Cycle is locked");
  const before = toCents(p.before);
  const inc = toCents(p.increment);
  const target = toCents(p.target);
  const warningAt = toCents(p.warningAt);
  const after = before + inc;
  return {
    before: fromCents(before),
    increment: fromCents(inc),
    after: fromCents(after),
    remaining: fromCents(after >= target ? 0n : target - after),
    overflow: fromCents(after > target ? after - target : 0n),
    alertNow: !p.alertAlreadyOn && after >= warningAt,
    lockNow: after >= target,
  };
}
