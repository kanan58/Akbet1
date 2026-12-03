// API address + retry rules. No React, no Firebase, so it can be tested on its own (npm run test:auth).

// Used only when NEXT_PUBLIC_API_URL is missing or unusable in a production build (a warning is logged).
// Change it if the API ever moves.
export const FALLBACK_API_URL = "https://akbet-e2np.onrender.com";
export const DEV_API_URL = "http://localhost:8080";

// Accepts what people actually paste into the Vercel box: spaces, quotes, trailing slashes,
// "[https://x](https://x)" markdown, "(https://x)", "<https://x>". Returns "https://host[:port][/path]" or "" if there is no usable URL.
export function normalizeApiUrl(raw: string | undefined | null): string {
  const m = String(raw ?? "").match(/https?:\/\/[^\s\[\]()<>"'`,;]+/i);
  if (!m) return "";
  try {
    const u = new URL(m[0]);
    return (u.origin + u.pathname).replace(/\/+$/, "");
  } catch { return ""; }
}

export interface ApiUrl { url: string; source: "env" | "fallback"; warning?: string }

export function isLoopbackOrigin(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  } catch {
    return false;
  }
}

export function isLoopbackMismatch(apiUrl: string, browserHostname?: string): boolean {
  if (!browserHostname) return false;
  const host = browserHostname.toLowerCase();
  const browserIsLocal = host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  return !browserIsLocal && isLoopbackOrigin(apiUrl);
}

export function resolveApiUrl(raw: string | undefined | null, production: boolean): ApiUrl {
  const url = normalizeApiUrl(raw);
  if (url) {
    const cleaned = url !== String(raw ?? "").trim();
    return { url, source: "env", warning: cleaned ? `NEXT_PUBLIC_API_URL was cleaned up (${JSON.stringify(raw)} -> ${url}). Fix it on Vercel.` : undefined };
  }
  const why = String(raw ?? "").trim() ? `NEXT_PUBLIC_API_URL (${JSON.stringify(raw)}) is not a valid URL` : "NEXT_PUBLIC_API_URL is not set";
  return production
    ? { url: FALLBACK_API_URL, source: "fallback", warning: `${why}; using ${FALLBACK_API_URL}. Set it on Vercel and redeploy.` }
    : { url: DEV_API_URL, source: "fallback", warning: `${why}; using ${DEV_API_URL}.` };
}

// 502/503/504 = the host is up but the app behind it is not (Render waking from sleep, Neon waking, deploy in progress).
export const isRetryableStatus = (s: number) => s === 502 || s === 503 || s === 504;

// delays before retry 1, 2, 3, 4 (ms). With a 20 s timeout per attempt this covers a ~50 s Render cold start.
export const RETRY_DELAYS = [1500, 3000, 6000, 10000];

// Message for a failed response. Prefer the server's own words; otherwise say what the status means.
export function httpErrorMessage(status: number, serverMessage?: unknown): string {
  if (typeof serverMessage === "string" && serverMessage) return serverMessage;
  if (isRetryableStatus(status)) return "The server is starting up. Wait a few seconds and try again.";
  return `Request failed (HTTP ${status}).`;
}
