// Pure checks (no database) for the agent coin cycle rules: exact 5% math, the 40,000 warning, the 50,000 lock.
//   npm run test:cycle
import { COMMISSION_RATE, computeIncrement, fromCents, incrementCents, stepCycle, toCents } from "../src/agentCycle/math.ts";

let fails = 0;
const ok = (name: string, cond: boolean) => { console.log((cond ? "PASS " : "FAIL ") + name); if (!cond) fails++; };
const throws = (f: () => unknown) => { try { f(); return false; } catch { return true; } };

// ---------- D * 0.05, exactly, rounded half up to the cent ----------
ok("rate constant is 0.0500", COMMISSION_RATE === "0.0500");
ok("5% of 1000.00 is 50.00", computeIncrement("1000.00") === "50.00");
ok("5% of 1000 (number) is 50.00", computeIncrement(1000) === "50.00");
ok("5% of 100000.00 is 5000.00", computeIncrement("100000.00") === "5000.00");
ok("5% of 10.10 is 0.51 (0.505 rounds half up)", computeIncrement("10.10") === "0.51");
ok("5% of 0.10 is 0.01 (0.005 rounds half up)", computeIncrement("0.10") === "0.01");
ok("5% of 0.20 is exactly 0.01", computeIncrement("0.20") === "0.01");
ok("5% of 0.01 is 0.00 (0.0005 rounds down)", computeIncrement("0.01") === "0.00");
ok("5% of 19.99 is 1.00 (0.9995 rounds up)", computeIncrement("19.99") === "1.00");
ok("5% of 798999.80 is 39949.99", computeIncrement("798999.80") === "39949.99");
ok("5% of 1234567.89 is 61728.39", computeIncrement("1234567.89") === "61728.39");
ok("5% of 99999999.99 is 5000000.00", computeIncrement("99999999.99") === "5000000.00");

// ---------- no floating point drift ----------
{
  // 0.1 + 0.2 is 0.30000000000000004 in floating point; the amount is still read as exactly 0.30
  ok("0.1 + 0.2 is read as exactly 0.30", fromCents(toCents(0.1 + 0.2)) === "0.30");
  // adding 5% of 0.20 ten thousand times must be exactly 100.00, with no drift
  let total = 0n;
  for (let i = 0; i < 10_000; i++) total += incrementCents(toCents("0.20"));
  ok("10,000 increments of 0.01 add up to exactly 100.00", fromCents(total) === "100.00");
  // 5% of 1.10 added 3 times in floating point is not 0.165; in cents it is exact
  ok("increment of 1.10 is 0.06 (0.055 rounds half up)", computeIncrement("1.10") === "0.06");
}

// ---------- bad amounts are refused, never guessed ----------
ok("refuses 3 decimals", throws(() => toCents("10.123")));
ok("refuses negative", throws(() => toCents("-1.00")));
ok("refuses NaN", throws(() => toCents(Number.NaN)));
ok("refuses Infinity", throws(() => toCents(Number.POSITIVE_INFINITY)));
ok("refuses text", throws(() => toCents("12abc")));
ok("refuses a number with more than 2 decimals", throws(() => toCents(10.123)));
ok("fromCents/toCents round trip", fromCents(toCents("12345.60")) === "12345.60");

// ---------- the cycle rule ----------
const base = { target: "50000.00", warningAt: "40000.00", alertAlreadyOn: false, alreadyLocked: false };
{
  const s = stepCycle({ ...base, before: "0.00", increment: "50.00" });
  ok("first deposit: after 50.00, remaining 49950.00, no alert, no lock", s.after === "50.00" && s.remaining === "49950.00" && !s.alertNow && !s.lockNow);
}
{
  const s = stepCycle({ ...base, before: "39999.98", increment: "0.01" });
  ok("39,999.99 does not raise the warning", s.after === "39999.99" && !s.alertNow && !s.lockNow);
}
{
  const s = stepCycle({ ...base, before: "39999.99", increment: "0.01" });
  ok("exactly 40,000.00 raises the warning, no lock", s.after === "40000.00" && s.alertNow && !s.lockNow && s.remaining === "10000.00");
}
{
  const s = stepCycle({ ...base, before: "40000.00", increment: "1000.00", alertAlreadyOn: true });
  ok("warning is raised only once per cycle", s.after === "41000.00" && !s.alertNow && !s.lockNow);
}
{
  const s = stepCycle({ ...base, before: "49999.98", increment: "0.01", alertAlreadyOn: true });
  ok("49,999.99 does not lock", s.after === "49999.99" && !s.lockNow && s.remaining === "0.01");
}
{
  const s = stepCycle({ ...base, before: "49999.99", increment: "0.01", alertAlreadyOn: true });
  ok("exactly 50,000.00 locks, remaining 0, no overflow", s.after === "50000.00" && s.lockNow && s.remaining === "0.00" && s.overflow === "0.00");
}
{
  const s = stepCycle({ ...base, before: "39000.00", increment: "16000.00" });
  ok("a deposit that jumps from 39,000 to 55,000 raises the warning AND locks, overflow 5,000", s.alertNow && s.lockNow && s.remaining === "0.00" && s.overflow === "5000.00");
}
ok("a locked cycle refuses another increment", throws(() => stepCycle({ ...base, before: "50000.00", increment: "1.00", alreadyLocked: true })));

process.exit(fails ? 1 : 0);
