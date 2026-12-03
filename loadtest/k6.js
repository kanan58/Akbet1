// Load test with k6 (https://k6.io). Run it against a STAGING copy, never production.
//   k6 run -e BASE_URL=https://staging-api -e TOKENS=tok1,tok2,tok3 loadtest/k6.js
// TOKENS = Firebase ID tokens of test customers signed in with email/password (they last 1 hour; use verified emails or set REQUIRE_EMAIL_VERIFICATION=false on staging). The staging API needs DISABLE_RATE_LIMITS=true.
import http from "k6/http";
import { check, sleep } from "k6";

const BASE = __ENV.BASE_URL;
const TOKENS = (__ENV.TOKENS || "").split(",").filter(Boolean);

export const options = {
  scenarios: {
    // about 2,500 people online at the same time = a busy evening for 100,000 visitors a day
    evening: {
      executor: "ramping-vus",
      stages: [
        { duration: "2m", target: 250 },
        { duration: "4m", target: 1000 },
        { duration: "4m", target: 2500 },
        { duration: "3m", target: 2500 },
        { duration: "2m", target: 0 },
      ],
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],      // under 1% errors
    http_req_duration: ["p(95)<800"],    // 95% of requests under 0.8 s
  },
};

export default function () {
  const token = TOKENS[__VU % TOKENS.length];
  const h = { headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } };

  const r = Math.random();
  if (r < 0.55) {                         // browsing matches
    check(http.get(`${BASE}/sports/events`, h), { "events 200": (x) => x.status === 200 });
  } else if (r < 0.75) {
    check(http.get(`${BASE}/wallet`, h), { "wallet 200": (x) => x.status === 200 });
  } else if (r < 0.9) {                   // casino round
    const x = http.post(`${BASE}/games/coinflip`, JSON.stringify({ amount: 10, pick: "heads" }), h);
    check(x, { "coinflip ok or no coins": (y) => y.status === 200 || y.status === 400 });
  } else {
    check(http.get(`${BASE}/history`, h), { "history 200": (y) => y.status === 200 });
  }
  sleep(5 + Math.random() * 10);          // people read the screen between taps
}
