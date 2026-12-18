// AK Prompt / Invite Code tests: format, collision-safe + idempotent generation for every role, the mandatory registration gate
// (required, invalid, valid, exempt super admin), privileged-field refusal, and guards that the routes and migration stay wired.
// No database or Firebase: an in-memory Queryable enforces the same rules as migration 026 (unique code, never changes, active inviter).
// Run: npm run test:prompt
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  PROMPT_CODE_RE, PromptCodeError, ensurePromptCode, exemptEmails, generatePromptCode, isPromptCodeExempt, normalizePromptCode,
  promptCodeFromBody, rejectPrivilegedFields, resolveRegistrationReferral, type Queryable,
} from "../src/auth/promptCode.ts";

let passed = 0;
const t = async (name: string, fn: () => unknown | Promise<unknown>) => {
  try { await fn(); passed++; console.log("ok   " + name); }
  catch (e) { console.error("FAIL " + name + "\n" + (e as Error).stack); process.exitCode = 1; }
};
const rejects = async (p: Promise<unknown>, code: string, status = 400) => {
  try { await p; } catch (e: any) {
    assert.ok(e instanceof PromptCodeError, "expected PromptCodeError, got " + e);
    assert.equal(e.code, code); assert.equal(e.status, status); return;
  }
  assert.fail("expected " + code + " but nothing was thrown");
};

// ------------------------------------------------------------------ in-memory users table
type U = { id: string; role: string; status: string; disabled: boolean; prompt_code: string | null };
class FakeDb implements Queryable {
  users: U[] = [];
  n = 0;
  add(role: string, over: Partial<U> = {}): U {
    const u: U = { id: "u" + ++this.n, role, status: "active", disabled: false, prompt_code: null, ...over };
    this.users.push(u); return u;
  }
  async query(text: string, v: unknown[] = []) {
    const q = text.trim().toLowerCase();
    if (q.startsWith("savepoint") || q.startsWith("release") || q.startsWith("rollback")) return { rows: [] };
    if (q.startsWith("select id from users where prompt_code")) {
      const u = this.users.find((x) => x.prompt_code === v[0] && x.status === "active" && !x.disabled);
      return { rows: u ? [{ id: u.id }] : [] };
    }
    if (q.startsWith("select prompt_code from users where id")) {
      const u = this.users.find((x) => x.id === v[0]);
      return { rows: u ? [{ prompt_code: u.prompt_code }] : [] };
    }
    if (q.startsWith("update users set prompt_code")) {
      const u = this.users.find((x) => x.id === v[0]);
      if (!u || u.prompt_code) return { rows: [] };                       // "and prompt_code is null"
      if (this.users.some((x) => x.prompt_code === v[1])) throw Object.assign(new Error("duplicate key"), { code: "23505", constraint: "users_prompt_code_uq" });
      u.prompt_code = v[1] as string; return { rows: [{ prompt_code: u.prompt_code }] };
    }
    throw new Error("unexpected query: " + text);
  }
}
const ROLES = ["customer", "agent", "sub_admin", "super_admin"];
const ENV = { SUPER_ADMIN_EMAIL: "Boss@Example.com" };                    // test env, never process.env

// ------------------------------------------------------------------ format
await t("generated codes are AK + 7 digits and zero-padded", () => {
  for (let i = 0; i < 2000; i++) assert.match(generatePromptCode(), PROMPT_CODE_RE);
  assert.equal(generatePromptCode(() => 0), "AK0000000");
  assert.equal(generatePromptCode(() => 7), "AK0000007");
  assert.equal(generatePromptCode(() => 9_999_999), "AK9999999");
});
await t("format regex accepts AK1243575 (repeated digits are fine) and rejects look-alikes", () => {
  for (const ok of ["AK1243575", "AK0000000", "AK9999999"]) assert.match(ok, PROMPT_CODE_RE);
  for (const bad of ["", "AK", "AK123456", "AK12345678", "ak1243575", "AB1243575", "AK12435A5", " AK1243575", "AK1243575\n", "AK-1243575", "AK١٢٤٣٥٧٥"])
    assert.doesNotMatch(bad, PROMPT_CODE_RE, JSON.stringify(bad));
});
await t("normalize: trims, upper-cases, drops spaces and hyphens, ignores non-strings", () => {
  assert.equal(normalizePromptCode("  ak-124 3575 "), "AK1243575");
  assert.equal(normalizePromptCode(undefined), ""); assert.equal(normalizePromptCode(12345), ""); assert.equal(normalizePromptCode(null), "");
});

// ------------------------------------------------------------------ generation: every role, idempotent, collision-safe
await t("every role gets a code on request; asking again returns the same code (idempotent)", async () => {
  const db = new FakeDb();
  for (const role of ROLES) {
    const u = db.add(role);
    const a = await ensurePromptCode(db, u.id);
    assert.match(a.code, PROMPT_CODE_RE); assert.equal(a.created, true);
    const b = await ensurePromptCode(db, u.id);
    assert.equal(b.code, a.code); assert.equal(b.created, false);
    assert.equal(u.prompt_code, a.code);
  }
});
await t("no duplicate codes across 1500 accounts, even when the generator keeps drawing taken codes", async () => {
  const db = new FakeDb();
  let calls = 0;
  const squeezed = () => "AK" + String(calls++ % 400).padStart(7, "0");     // tiny space on purpose: forces many collisions
  const ids: string[] = [];
  for (let i = 0; i < 400; i++) ids.push(db.add(ROLES[i % 4]).id);
  for (const id of ids) await ensurePromptCode(db, id, { gen: squeezed, maxAttempts: 1000 });
  const codes = db.users.map((u) => u.prompt_code);
  assert.equal(new Set(codes).size, codes.length);
  const big = new FakeDb();
  for (let i = 0; i < 1500; i++) await ensurePromptCode(big, big.add(ROLES[i % 4]).id);
  const all = big.users.map((u) => u.prompt_code);
  assert.equal(new Set(all).size, all.length); all.forEach((c) => assert.match(c!, PROMPT_CODE_RE));
});
await t("a taken code is skipped; a full code space gives a clean 503", async () => {
  const db = new FakeDb();
  db.add("customer", { prompt_code: "AK1111111" });
  const u = db.add("agent");
  const seq = ["AK1111111", "AK1111111", "AK2222222"];
  assert.equal((await ensurePromptCode(db, u.id, { gen: () => seq.shift()! })).code, "AK2222222");
  const v = db.add("customer");
  await rejects(ensurePromptCode(db, v.id, { gen: () => "AK1111111", maxAttempts: 5 }), "PROMPT_CODE_UNAVAILABLE", 503);
  assert.equal(v.prompt_code, null);
});
await t("unknown account is a 404; a code is never overwritten", async () => {
  const db = new FakeDb();
  await rejects(ensurePromptCode(db, "nope"), "ACCOUNT_NOT_FOUND", 404);
  const u = db.add("customer", { prompt_code: "AK5550001" });
  await ensurePromptCode(db, u.id, { gen: () => "AK9990009" });
  assert.equal(u.prompt_code, "AK5550001");
});

// ------------------------------------------------------------------ mandatory registration gate
await t("blank / missing code is rejected (PROMPT_CODE_REQUIRED)", async () => {
  const db = new FakeDb(); db.add("customer", { prompt_code: "AK1243575" });
  for (const raw of [undefined, null, "", "   ", "-", 0]) await rejects(resolveRegistrationReferral(db, { rawCode: raw, email: "new@x.com" }, ENV), "PROMPT_CODE_REQUIRED");
});
await t("malformed, unknown, frozen, disabled and closed codes are rejected (PROMPT_CODE_INVALID)", async () => {
  const db = new FakeDb();
  db.add("customer", { prompt_code: "AK1243575" });
  db.add("agent", { prompt_code: "AK2000002", status: "frozen" });
  db.add("agent", { prompt_code: "AK3000003", disabled: true });
  db.add("agent", { prompt_code: "AK4000004", status: "closed" });
  for (const raw of ["AK12", "XX1243575", "AK124357X", "AK12435755", "AK9999999", "AK2000002", "AK3000003", "AK4000004", "'; drop table users;--"])
    await rejects(resolveRegistrationReferral(db, { rawCode: raw, email: "new@x.com" }, ENV), "PROMPT_CODE_INVALID");
});
await t("a valid code of ANY role is accepted and returns the inviter id (typing variants allowed)", async () => {
  const db = new FakeDb();
  const owners = ROLES.map((r, i) => db.add(r, { prompt_code: "AK700000" + (i + 1) }));
  for (const o of owners) {
    const r = await resolveRegistrationReferral(db, { rawCode: o.prompt_code, email: "new@x.com" }, ENV);
    assert.equal(r.referredByUserId, o.id); assert.equal(r.promptCode, o.prompt_code);
  }
  const r = await resolveRegistrationReferral(db, { rawCode: " ak-700 0001 ", email: null }, ENV);
  assert.equal(r.referredByUserId, owners[0].id);
});
await t("initial Super Admin (SUPER_ADMIN_EMAIL) and dadekoof@gmail.com register without a code", async () => {
  const db = new FakeDb();
  for (const email of ["boss@example.com", "BOSS@example.com", "dadekoof@gmail.com", "DadeKoof@Gmail.com"]) {
    const r = await resolveRegistrationReferral(db, { rawCode: "", email }, ENV);
    assert.deepEqual(r, { promptCode: null, referredByUserId: null });
    assert.deepEqual(await resolveRegistrationReferral(db, { rawCode: "garbage", email }, ENV), { promptCode: null, referredByUserId: null });
  }
});
await t("exempt email with a valid code still records the inviter", async () => {
  const db = new FakeDb(); const o = db.add("agent", { prompt_code: "AK6060606" });
  assert.equal((await resolveRegistrationReferral(db, { rawCode: "AK6060606", email: "boss@example.com" }, ENV)).referredByUserId, o.id);
});
await t("exemption is email-exact: look-alikes, phone-only sign-ups and other people are NOT exempt", async () => {
  const db = new FakeDb();
  for (const email of ["boss@example.com.evil.io", "xboss@example.com", "boss+1@example.com", null, undefined, ""])
    await rejects(resolveRegistrationReferral(db, { rawCode: "", email }, ENV), "PROMPT_CODE_REQUIRED");
  assert.equal(isPromptCodeExempt("dadekoof@gmail.com.au", ENV), false);
  assert.equal(isPromptCodeExempt("anyone@example.com", ENV), false);
});
await t("exempt list is configurable; setting it empty leaves only SUPER_ADMIN_EMAIL; default super admin is built in", () => {
  assert.deepEqual([...exemptEmails({ PROMPT_CODE_EXEMPT_EMAILS: "", SUPER_ADMIN_EMAIL: "S@x.com" })], ["s@x.com"]);
  assert.deepEqual([...exemptEmails({ PROMPT_CODE_EXEMPT_EMAILS: " A@x.com ,b@x.com", SUPER_ADMIN_EMAIL: "s@x.com" })].sort(), ["a@x.com", "b@x.com", "s@x.com"]);
  assert.ok(exemptEmails({}).has("keolkanan@gmail.com") && exemptEmails({}).has("dadekoof@gmail.com"));
});

// ------------------------------------------------------------------ no self-assigned privileges on public sign-up
await t("sign-up bodies that try to set role, wallet or the inviter are refused (FIELD_NOT_ALLOWED)", () => {
  for (const k of ["role", "Role", "status", "balance", "agentId", "agent_id", "referred_by_user_id", "referredByUserId", "referrer", "firebase_uid", "permissions", "super_admin"]) {
    assert.throws(() => rejectPrivilegedFields({ email: "a@b.co", promptCode: "AK1243575", [k]: "x" }),
      (e: any) => e instanceof PromptCodeError && e.code === "FIELD_NOT_ALLOWED" && e.status === 400, k);
  }
  assert.doesNotThrow(() => rejectPrivilegedFields({ method: "email", email: "a@b.co", fullName: "A", password: "x", promptCode: "AK1243575" }));
  assert.doesNotThrow(() => rejectPrivilegedFields(undefined));
});
await t("promptCode and prompt_code spellings are both read from the body", () => {
  assert.equal(promptCodeFromBody({ promptCode: "AK1" }), "AK1"); assert.equal(promptCodeFromBody({ prompt_code: "AK2" }), "AK2");
  assert.equal(promptCodeFromBody(null), undefined);
});

// ------------------------------------------------------------------ wiring guards (the routes and migration must keep using the rules)
const src = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
await t("register/start and register/verify both enforce the gate; role stays 'customer'; inviter stored server-side", () => {
  const s = src("../src/auth/authPublic.ts");
  assert.equal((s.match(/resolveRegistrationReferral\(/g) ?? []).length, 3, "gate at /start, before the one-time code is spent, and again when the account is created");
  assert.ok(s.indexOf("await precheckInvite(b.challengeId)") > 0 && s.indexOf("await precheckInvite(b.challengeId)") < s.indexOf("await verifyOtp(b.challengeId"), "the invite code is checked before verifyOtp consumes the code");
  assert.equal((s.match(/guardSignupBody\(req\.body\)/g) ?? []).length, 2);
  assert.match(s, /referred_by_user_id\)\s*\n?\s*values[^]*'customer', \$8\)/);
  assert.match(s, /referral\.referredByUserId\]\)/);
  assert.doesNotMatch(s, /req\.body[^;\n]*\brole\b/);
});
await t("token auto-create is gated and sub-admins may fetch their own code", () => {
  const s = src("../src/auth/rbac.ts");
  assert.match(s, /isPromptCodeExempt\(email\)/); assert.match(s, /PROMPT_CODE_REQUIRED/); assert.match(s, /\(profile\|change-password\|prompt-code\)/);
});
await t("profile exposes promptCode and has idempotent GET/POST /me/prompt-code", () => {
  const s = src("../src/routes/profile.ts");
  assert.match(s, /promptCode: r\.prompt_code/); assert.match(s, /profileRouter\.get\("\/prompt-code"/); assert.match(s, /profileRouter\.post\("\/prompt-code"/);
  assert.match(s, /"prompt_code", "promptcode"/, "PATCH /me/profile cannot set it");
});
await t("migration 026: unique index, format check, trigger for every insert, immutable code, backfill, no self-referral", () => {
  const m = src("../../../db/migrations/026_prompt_codes.sql");
  for (const re of [/create unique index if not exists users_prompt_code_uq on users \(prompt_code\)/, /\^AK\[0-9\]\{7\}\$/,
    /before insert on users/, /before update of prompt_code on users/, /where prompt_code is null/, /referred_by_user_id <> id/, /referred_by_user_id uuid references users\(id\)/])
    assert.match(m, re);
});

console.log(`\n${passed} passed${process.exitCode ? ", SOME FAILED" : ""}`);
