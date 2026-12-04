// CORS origin list parsing + matching. Pure functions (no Express, no env) so they can be tested on their own.
//
// ALLOWED_ORIGINS is a comma-separated list of origins, e.g.
//   https://akbet.example.com,https://akbet.pages.dev,https://*.akbet.pages.dev  (preview deployments)
//  - "*" matches exactly ONE DNS label (letters, digits, "-"), never dots
//  - a wildcard host needs at least two dots (https://*.com is refused)

export type OriginMatcher = (origin: string) => boolean;
export interface ParsedOrigins { exact: string[]; patterns: string[]; warnings: string[]; test: OriginMatcher }

const STRIP = /^[\s"'`\[\]()<>]+|[\s"'`\[\]()<>;]+$/g;

export function parseOrigins(raw: string | undefined): ParsedOrigins {
  const warnings: string[] = [];
  const exact = new Set<string>();
  const patterns = new Map<string, RegExp>();

  for (const piece of String(raw ?? "").split(/[,\s]+/)) {
    let o = piece.replace(STRIP, "").replace(/\/+$/, "").toLowerCase();
    if (!o) continue;
    if (!/^https?:\/\//.test(o)) {
      warnings.push(`"${piece}" has no http(s):// in front; using https://${o}`);
      o = "https://" + o;
    }
    const m = o.match(/^(https?):\/\/([^/:?#]+)(:\d{1,5})?$/);
    if (!m) { warnings.push(`ignored "${piece}": not a plain origin (scheme://host[:port], no path)`); continue; }
    const [, scheme, host, port = ""] = m;
    if (!host.includes("*")) { exact.add(o); continue; }
    if (host.split(".").length < 3 || !/^[a-z0-9.*-]+$/.test(host)) {
      warnings.push(`ignored wildcard "${piece}": too broad or invalid (needs at least two dots, e.g. https://*.akbet.pages.dev)`);
      continue;
    }
    const hostRe = host.split("*").map((s) => s.replace(/[.]/g, "\\.")).join("[a-z0-9-]+");
    patterns.set(o, new RegExp(`^${scheme}://${hostRe}${port}$`));
  }

  const regexes = [...patterns.values()];
  return {
    exact: [...exact], patterns: [...patterns.keys()], warnings,
    test: (origin) => { const o = origin.toLowerCase(); return exact.has(o) || regexes.some((r) => r.test(o)); },
  };
}
