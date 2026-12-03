// Run: npm run test:auth
import { MSG, emailProblem, errorKey, friendly, passwordProblem } from "../src/lib/authErrors.ts";
import { isLoopbackMismatch } from "../src/lib/apiConfig.ts";

let fails = 0;
const ok = (name: string, cond: boolean) => { console.log((cond ? "PASS " : "FAIL ") + name); if (!cond) fails++; };

ok("valid email passes", emailProblem(" abebe@example.com ") === null);
for (const bad of ["", "abebe", "abebe@", "@example.com", "a b@example.com", "abebe@example"])
  ok(`bad email rejected: "${bad}"`, emailProblem(bad) === "badEmail");

ok("short password rejected", passwordProblem("abc12") === "weakPw");
ok("no number rejected", passwordProblem("abcdefghij") === "weakPw");
ok("no letter rejected", passwordProblem("12345678") === "weakPw");
ok("good password accepted", passwordProblem("birr2026x") === null);
ok("Amharic letters count as letters", passwordProblem("ኢትዮጵያ2026") === null);

ok("wrong password and unknown user look the same", errorKey("auth/wrong-password") === errorKey("auth/user-not-found") && errorKey("auth/invalid-credential") === "badCreds");
ok("duplicate email", errorKey("auth/email-already-in-use") === "emailInUse");
ok("unknown code falls back to generic", errorKey("auth/something-new") === "generic");
ok("our own codes", errorKey("app/mismatch") === "mismatch" && errorKey("app/not-verified") === "notVerified");

ok("English message", friendly({ code: "auth/too-many-requests" }, "en") === MSG.en.tooMany);
ok("Amharic message", friendly({ code: "auth/too-many-requests" }, "am") === MSG.am.tooMany);
ok("API message shown as sent", friendly(new Error("Account frozen"), "en") === "Account frozen");
ok("API unverified code translated", friendly({ code: "EMAIL_NOT_VERIFIED", message: "x" }, "am") === MSG.am.notVerified);
ok("API unreachable diagnostic", friendly({ code: "API_UNAVAILABLE" }, "en") === MSG.en.apiUnavailable);
ok("API misconfigured diagnostic", friendly({ code: "API_MISCONFIGURED" }, "en") === MSG.en.apiMisconfigured);
ok("offline network diagnostic", friendly({ code: "NETWORK" }, "en") === MSG.en.network);
ok("loopback API on deployed domain flagged", isLoopbackMismatch("http://localhost:8080", "akbet1.vercel.app"));
ok("loopback API on localhost allowed", !isLoopbackMismatch("http://localhost:8080", "localhost"));
ok("remote API on deployed domain allowed", !isLoopbackMismatch("https://akbet-e2np.onrender.com", "akbet1.vercel.app"));
ok("nothing known -> generic", friendly({}, "en") === MSG.en.generic);

// every key has text in both languages
for (const k of Object.keys(MSG.en)) ok(`both languages have "${k}"`, !!MSG.en[k as keyof typeof MSG.en] && !!MSG.am[k as keyof typeof MSG.am]);
process.exit(fails ? 1 : 0);
