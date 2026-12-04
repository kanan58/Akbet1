// API address, URL sanity checks and retry rules.
// No React and no Firebase in here, so it can be tested on its own (npm run test:auth).
//
// IMPORTANT: there is deliberately NO hidden fallback API address in production builds.
// If NEXT_PUBLIC_API_URL is missing or unusable the site says so instead of silently calling some other server.
// Only `next dev` passes a development address (see firebase.ts), so the localhost string is not even in production bundles.

// Accepts what people actually paste into a dashboard box: spaces, quotes, trailing slashes,
// "[https://x](https://x)" markdown, "(https://x)", "<https://x>". Returns "https://host[:port][/path]" or "" if there is no usable URL.
export function normalizeApiUrl(raw: string | undefined | null): string {
  const m = String(raw ?? "").match(/https?:\/\/[^\s\[\]()<>"'`,;]+/i);
  if (!m) return "";
  try {
    const u = new URL(m[0]);
    return (u.origin + u.pathname).replace(/\/+$/, "");
  } catch { return ""; }
}

export function isLoopbackOrigin(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]" || host.endsWith(".localhost");
  } catch {
    return false;
  }
}

const isLocalHostname = (h: string) => {
  const host = h.toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]" || host.endsWith(".localhost");
};

// True when a page served from a real domain is configured to call a loopback API (it can never work for visitors).
export function isLoopbackMismatch(apiUrl: string, browserHostname?: string): boolean {
  if (!browserHostname) return false;
  return !isLocalHostname(browserHostname) && isLoopbackOrigin(apiUrl);
}

export type ApiProblemCode = "API_NOT_CONFIGURED" | "API_MISCONFIGURED" | "API_INSECURE";
export interface ApiProblem { code: ApiProblemCode; message: string }
export interface ApiUrl {
  url: string;                    // "" when nothing usable is configured (production)
  raw: string;                    // what NEXT_PUBLIC_API_URL contained, for the error message
  source: "env" | "dev-default" | "none";
  problem?: ApiProblem;           // set when the build itself is misconfigured
  warning?: string;
}

export function resolveApiUrl(raw: string | undefined | null, production: boolean, devUrl?: string): ApiUrl {
  const rawStr = String(raw ?? "");
  const url = normalizeApiUrl(rawStr);
  if (url) {
    const cleaned = url !== rawStr.trim();
    return {
      url, raw: rawStr, source: "env",
      warning: cleaned ? `NEXT_PUBLIC_API_URL was cleaned up (${JSON.stringify(rawStr)} -> ${url}). Fix the variable in Cloudflare and redeploy.` : undefined,
    };
  }
  if (!production && devUrl) {
    return { url: devUrl, raw: rawStr, source: "dev-default", warning: `NEXT_PUBLIC_API_URL is not set; using ${devUrl} (development only).` };
  }
  {
    const why = rawStr.trim()
      ? `NEXT_PUBLIC_API_URL (${JSON.stringify(rawStr)}) is not a valid http(s) URL.`
      : "NEXT_PUBLIC_API_URL is not set.";
    return {
      url: "", raw: rawStr, source: "none",
      problem: {
        code: "API_NOT_CONFIGURED",
        message: `${why} Set it as a Cloudflare BUILD variable (https://<your-service>.onrender.com) and redeploy: it is baked in at build time.`,
      },
    };
  }
}

// Problems that can only be seen in the browser (where the page is really served from).
export function browserApiProblem(api: ApiUrl, loc?: { hostname: string; protocol: string }): ApiProblem | null {
  if (api.problem) return api.problem;
  if (!loc) return null;
  if (isLoopbackMismatch(api.url, loc.hostname)) {
    return {
      code: "API_MISCONFIGURED",
      message: `This site (${loc.hostname}) is configured to call ${api.url}, which only exists on a developer's own computer. Set NEXT_PUBLIC_API_URL to the Render API URL as a Cloudflare build variable and redeploy.`,
    };
  }
  if (loc.protocol === "https:" && /^http:\/\//i.test(api.url) && !isLoopbackOrigin(api.url)) {
    return {
      code: "API_INSECURE",
      message: `This https site is configured to call the insecure address ${api.url}; browsers block that. Use the https:// URL of the API.`,
    };
  }
  return null;
}

// 502/503/504 = the host is up but the app behind it is not (Render waking from sleep, Neon waking, deploy in progress).
export const isRetryableStatus = (s: number) => s === 502 || s === 503 || s === 504;

// delays before retry 1, 2, 3, 4 (ms). With a 15 s timeout per attempt this covers a ~50 s Render cold start.
export const RETRY_DELAYS = [1500, 3000, 6000, 10000];

// Message for a failed response. Prefer the server's own words; otherwise say what the status means.
export function httpErrorMessage(status: number, serverMessage?: unknown): string {
  if (typeof serverMessage === "string" && serverMessage) return serverMessage;
  if (isRetryableStatus(status)) return `The server is starting up (HTTP ${status}). Wait a few seconds and try again.`;
  return `Request failed (HTTP ${status}).`;
}
