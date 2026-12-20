// Support chat: intake bot validation and the who-may-do-what rules. Pure (no database). Run: npm run test:support
import assert from "node:assert/strict";
import * as B from "../src/support/bot.ts";
import * as R from "../src/support/rules.ts";

let n = 0;
const test = (name: string, fn: () => void) => { fn(); n++; console.log("ok -", name); };

test("categories, quick-reply chips and codes: every category has chips, codes are unique, texts are short", () => {
  assert.deepEqual([...B.CATEGORIES], ["deposit", "withdrawal", "agent_coin", "other"]);
  const all = new Set<string>();
  for (const c of B.CATEGORIES) {
    assert.ok(B.quickCodes(c).length >= 2, c);
    for (const code of B.quickCodes(c)) { assert.ok(!all.has(code), `duplicate code ${code}`); all.add(code); assert.ok(B.QUICK[c][code]!.length <= 60); assert.ok(/^[a-z_]+$/.test(code)); }
    assert.ok(B.CATEGORY_LABEL[c]);
  }
  assert.ok(B.isQuickCode("deposit", "paid_not_credited") && !B.isQuickCode("withdrawal", "paid_not_credited") && !B.isQuickCode("deposit", "__proto__"));
});

test("reference and amount parsing", () => {
  assert.equal(B.normalizeReference(" ft-1234 5678 "), "FT12345678");
  assert.equal(B.normalizeReference("ab"), null);
  assert.equal(B.normalizeReference("x".repeat(65)), null);
  assert.equal(B.parseAmount("500"), 500);
  assert.equal(B.parseAmount("1,250.5"), 1250.5);
  assert.equal(B.parseAmount(75), 75);
  for (const bad of ["0", "-5", "1.234", "abc", "", "1e9", "1000000000", "NaN", "5 000"]) assert.equal(B.parseAmount(bad), null, bad);
});

test("validateIntake: a tapped chip is enough, details are optional, bad input is named", () => {
  const ok = B.validateIntake({ category: "deposit", quickCode: "paid_not_credited" });
  assert.ok(ok.ok && ok.value.summary === "I paid but my balance did not change" && ok.value.reference === null && ok.value.amount === null);
  const full = B.validateIntake({ category: "withdrawal", reference: "tx 99-aa11", amount: "300", summary: "  money not here\r\n\r\n\r\n\r\nplease  " });
  assert.ok(full.ok && full.value.reference === "TX99AA11" && full.value.amount === 300 && full.value.summary === "money not here\n\nplease");
  const err = (v: object) => { const r = B.validateIntake(v as never); return r.ok ? "ok" : r.error; };
  assert.equal(err({}), "bad_category");
  assert.equal(err({ category: "refund" }), "bad_category");
  assert.equal(err({ category: "deposit" }), "summary_required");
  assert.equal(err({ category: "deposit", quickCode: "wd_rejected" }), "bad_quick_code");
  assert.equal(err({ category: "deposit", quickCode: "agent_silent", reference: "a" }), "bad_reference");
  assert.equal(err({ category: "deposit", quickCode: "agent_silent", amount: "-1" }), "bad_amount");
  assert.equal(err({ category: "other", summary: "hi", reference: "", amount: null, quickCode: "" }), "ok");
});

test("text cleaning removes control characters and caps the length; the intake message is built server-side", () => {
  assert.equal(B.cleanText("a\u0000b\u0007c\u001bd", 50), "abcd");
  assert.equal(B.cleanText("x".repeat(600), B.MAX_SUMMARY).length, B.MAX_SUMMARY);
  const r = B.validateIntake({ category: "deposit", reference: "FT1234", amount: 10, summary: "hello" });
  assert.ok(r.ok);
  if (r.ok) { const body = B.intakeBody(r.value); assert.ok(body.startsWith("Category: Deposit issue\nReference: FT1234\nAmount: 10\nDetails: hello")); assert.ok(body.length <= B.MAX_MESSAGE); }
});

test("bot lines carry a key (so each screen can translate them) and never promise a time or an outcome", () => {
  const lines = [B.GREET, B.SAFETY, B.REOPENED, B.queuedLine(7, true), B.queuedLine(7, false), B.statusLine("RESOLVED"), ...B.CATEGORIES.map((c) => B.tipFor(c)).filter(Boolean) as B.BotLine[]];
  for (const l of lines) { assert.ok(/^[a-z_]+$/.test(l.key), l.key); assert.ok(l.text.length > 3); assert.ok(!/\b(minutes?|hours?|refund(ed)?|guarantee)/i.test(l.text), l.text); }
  assert.equal(B.queuedLine(7, true).key, "queued_agent");
  assert.ok(B.queuedLine(7, false).text.includes("#7"));
  assert.equal(B.statusLine("IN_REVIEW").key, "status_in_review");
  assert.ok(B.SAFETY.text.toLowerCase().includes("password"));
});

// ---- authorization matrix ----
const A1: R.Actor = { id: "agent-1", role: "agent" }, A2: R.Actor = { id: "agent-2", role: "agent" };
const SUB: R.Actor = { id: "sub-1", role: "sub_admin" }, SUPER: R.Actor = { id: "super-1", role: "super_admin" };
const CUS: R.Actor = { id: "cust-1", role: "customer" }, OTHER: R.Actor = { id: "cust-2", role: "customer" };
const t = (o: Partial<R.Ticket> = {}): R.Ticket => ({ customer_id: "cust-1", agent_id: "agent-1", assigned_to: null, status: "OPEN", ...o });

test("canView: customers own tickets only; agents their customers' or the ones they took; the support team everything", () => {
  assert.ok(R.canView(CUS, t()) && !R.canView(OTHER, t()));
  assert.ok(R.canView(A1, t()) && !R.canView(A2, t()));
  assert.ok(R.canView(A2, t({ assigned_to: "agent-2" })), "an agent who took it can see it");
  assert.ok(!R.canView(A1, t({ agent_id: null })), "ticket without an agent is not an agent's");
  assert.ok(R.canView(SUB, t()) && R.canView(SUPER, t({ agent_id: null })));
});

test("canStaffPost / canClaim", () => {
  assert.ok(R.canStaffPost(A1, t()) && !R.canStaffPost(A2, t()) && !R.canStaffPost(CUS, t()) && R.canStaffPost(SUB, t()));
  assert.ok(R.canClaim(A1, t()) && R.canClaim(A1, t({ assigned_to: "agent-1" })));
  assert.ok(!R.canClaim(A1, t({ assigned_to: "sub-1" })), "an agent cannot take a ticket from someone else");
  assert.ok(!R.canClaim(A2, t()) && !R.canClaim(CUS, t()));
  assert.ok(R.canClaim(SUB, t({ assigned_to: "agent-1" })), "the support team can take over");
});

test("status moves: customers never; agents anything except leaving ESCALATED; the support team anything", () => {
  const S = R.STATUSES;
  for (const from of S) for (const to of S) {
    assert.equal(R.canTransition(CUS, t({ status: from }), to), false);
    assert.equal(R.canTransition(A2, t({ status: from }), to), false, "other agents cannot");
    assert.equal(R.canTransition(SUB, t({ status: from }), to), from !== to);
    assert.equal(R.canTransition(SUPER, t({ status: from }), to), from !== to);
    assert.equal(R.canTransition(A1, t({ status: from }), to), from !== to && from !== "ESCALATED", `${from}->${to}`);
  }
  assert.deepEqual(R.allowedStatuses(A1, t({ status: "ESCALATED" })), []);
  assert.deepEqual(R.allowedStatuses(SUB, t({ status: "ESCALATED" })), ["OPEN", "IN_REVIEW", "RESOLVED"]);
  assert.deepEqual(R.allowedStatuses(A1, t()), ["IN_REVIEW", "RESOLVED", "ESCALATED"]);
});

test("internal notes are never visible to a customer and cannot be written by one", () => {
  const msgs = [{ id: 1, internal: false }, { id: 2, internal: true }, { id: 3, internal: false }];
  assert.deepEqual(R.visibleTo("customer", msgs).map((m) => m.id), [1, 3]);
  for (const role of ["agent", "sub_admin", "super_admin"] as const) assert.equal(R.visibleTo(role, msgs).length, 3);
  assert.equal(R.canWriteInternal("customer"), false);
  assert.ok(R.canWriteInternal("agent") && R.canWriteInternal("sub_admin"));
});

test("customers see staff only as 'agent' or 'support' (no roles, no ids)", () => {
  assert.equal(R.senderLabelForCustomer("agent"), "agent");
  assert.equal(R.senderLabelForCustomer("sub_admin"), "support");
  assert.equal(R.senderLabelForCustomer("super_admin"), "support");
  assert.equal(R.senderLabelForCustomer("bot"), "bot");
  assert.equal(R.senderLabelForCustomer("customer"), "customer");
  assert.equal(R.senderLabelForCustomer("anything-else"), "support");
});

test("idempotency keys and limits", () => {
  assert.ok(R.isSafeKey("abc12345") && R.isSafeKey("k_".padEnd(80, "x")));
  for (const bad of ["short", "has space 123", "x".repeat(81), 12345678, null, "semi;colon1"]) assert.equal(R.isSafeKey(bad), false);
  assert.ok(R.MAX_ACTIVE_THREADS >= 1 && R.MAX_THREADS_PER_DAY >= R.MAX_ACTIVE_THREADS && R.MAX_THREAD_MESSAGES >= 50);
});

test("assign to the Sub-Agent desk", () => {
  assert.ok(R.canAssign(A1, t()) && R.canAssign(SUB, t()) && R.canAssign(SUPER, t({ status: "ESCALATED" })));
  assert.ok(!R.canAssign(A1, t({ status: "ESCALATED" })), "an agent cannot move an escalated ticket on");
  assert.ok(!R.canAssign(A2, t()), "an agent who does not own the ticket cannot assign it");
  assert.ok(!R.canAssign(SUB, t({ status: "RESOLVED" })), "closed tickets are not handed over");
  assert.ok(!R.canAssign(CUS, t()) && !R.canAssign(OTHER, t()), "customers never assign");
  assert.ok(R.isAssignee("sub_admin") && !R.isAssignee("agent") && !R.isAssignee("customer") && !R.isAssignee("super_admin"));
  assert.equal(R.CHAT_MAX, 500);
});

console.log(`\n${n} support tests passed`);
