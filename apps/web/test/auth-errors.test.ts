// Run: npm run test:auth
import { MSG, detailOf, emailProblem, errorKey, friendly, passwordProblem } from "../src/lib/authErrors.ts";
import { browserApiProblem, isLoopbackMismatch, resolveApiUrl } from "../src/lib/apiConfig.ts";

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
ok("loopback API on deployed domain flagged", isLoopbackMismatch("http://localhost:8080", "akbet.pages.dev"));
ok("loopback API on localhost allowed", !isLoopbackMismatch("http://localhost:8080", "localhost"));
ok("remote API on deployed domain allowed", !isLoopbackMismatch("https://akbet-api.onrender.com", "akbet.pages.dev"));
ok("nothing known -> generic", friendly({}, "en") === MSG.en.generic);

// ---- no hidden localhost / hardcoded fallback in production builds ----
const prodMissing = resolveApiUrl(undefined, true);
ok("prod: missing API URL gives NO url", prodMissing.url === "" && prodMissing.problem?.code === "API_NOT_CONFIGURED");
const prodBad = resolveApiUrl("not a url", true);
ok("prod: invalid API URL gives NO url", prodBad.url === "" && prodBad.problem?.code === "API_NOT_CONFIGURED");
ok("dev: missing API URL uses localhost", resolveApiUrl("", false, "http://localhost:8080").url === "http://localhost:8080");
ok("prod: pasted markdown url is cleaned", resolveApiUrl("[https://a.onrender.com/](https://a.onrender.com/)", true).url === "https://a.onrender.com");
const loop = resolveApiUrl("http://localhost:8080", true);
ok("prod build with localhost API flagged on a real domain", browserApiProblem(loop, { hostname: "akbet.pages.dev", protocol: "https:" })?.code === "API_MISCONFIGURED");
ok("localhost API allowed when browsing localhost", browserApiProblem(loop, { hostname: "localhost", protocol: "http:" }) === null);
ok("http API on https site flagged", browserApiProblem(resolveApiUrl("http://api.example.com", true), { hostname: "akbet.pages.dev", protocol: "https:" })?.code === "API_INSECURE");
ok("good API passes", browserApiProblem(resolveApiUrl("https://akbet-api.onrender.com", true), { hostname: "akbet.pages.dev", protocol: "https:" }) === null);

// ---- diagnostics carry the facts ----
const cors = friendly({ code: "API_CORS_BLOCKED", target: "https://akbet-api.onrender.com", path: "/me", origin: "https://akbet.pages.dev" }, "en");
ok("CORS message names API url and site origin", cors.includes("https://akbet-api.onrender.com/me") && cors.includes("https://akbet.pages.dev") && cors.startsWith(MSG.en.apiCors));
ok("HTTP 503 shows status and url", friendly({ code: "SERVER_UNAVAILABLE", status: 503, target: "https://x.onrender.com", path: "/me" }, "en").includes("HTTP 503"));
ok("HTTP 500 server text keeps detail", friendly({ message: "Server error", status: 500, target: "https://x.onrender.com", path: "/wallet" }, "en").includes("https://x.onrender.com/wallet"));
ok("HTTP 409 stays clean", friendly({ message: "Duplicate request", status: 409, target: "https://x.onrender.com" }, "en") === "Duplicate request");
ok("detailOf empty without facts", detailOf({}) === "");
ok("Firebase network error is NOT the generic offline text", errorKey("auth/network-request-failed") === "authNetwork");
ok("Firebase config errors explained", errorKey("auth/api-key-not-valid") === "firebaseConfig" && errorKey("auth/unauthorized-domain") === "firebaseConfig");
ok("API timeout explained", friendly({ code: "API_TIMEOUT" }, "en") === MSG.en.apiTimeout);
ok("API not configured explained", friendly({ code: "API_NOT_CONFIGURED" }, "en") === MSG.en.apiNotConfigured);
ok("App Check error translated with detail", friendly({ code: "APP_CHECK_FAILED", status: 401, target: "https://x.onrender.com", path: "/me", origin: "https://akbet1.kedirkufa4.workers.dev" }, "en").startsWith(MSG.en.appCheck));
ok("TOKEN_INVALID includes API detail when present", friendly({ code: "TOKEN_INVALID", status: 401, target: "https://x.onrender.com", path: "/me", origin: "https://akbet1.kedirkufa4.workers.dev" }, "en").includes("HTTP 401"));

// every key has text in both languages
for (const k of Object.keys(MSG.en)) ok(`both languages have "${k}"`, !!MSG.en[k as keyof typeof MSG.en] && !!MSG.am[k as keyof typeof MSG.am]);
process.exit(fails ? 1 : 0);
