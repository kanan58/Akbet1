// Bottom bar / Account / support chat contract. Reads the sources (no browser needed), fails loudly if the swap regresses.
import { existsSync, readFileSync } from "node:fs";

const url = (p: string) => new URL(`../${p}`, import.meta.url);
const src = (p: string) => readFileSync(url(p), "utf8");
let fails = 0;
const ok = (name: string, cond: boolean) => { console.log(`${cond ? "PASS" : "FAIL"}  ${name}`); if (!cond) fails++; };

const ui = src("src/ui.tsx");
const nav = ui.slice(ui.indexOf("const NAV_ITEMS"), ui.indexOf("export function CustomerShell"));
ok("bottom bar has Chat -> /support", /href: "\/support", icon: "chat", key: "chat"/.test(nav));
ok("bottom bar no longer has History", !/history/i.test(nav));
ok("bottom bar items are exactly Home, Sports, Games, Wallet, Chat", ["/home", "/sports", "/games", "/wallet", "/support"].every((h) => nav.includes(`href: "${h}"`)) && (nav.match(/href:/g) ?? []).length === 5);
ok("Account item is still in the bar", /<AccountNavItem variant="nav" \/>/.test(ui));
ok("Chat label and unread badge are wired", /tr\(codeOf\(lang\), "chat"\)/.test(ui) && /useSupportBadge\(path === "\/support"\)/.test(ui));
ok("dictionary has a Chat label in English and Amharic", /history: "History", chat: "Chat"/.test(ui) && /history: "ታሪክ", chat: "ውይይት"/.test(ui));
ok("Chat icon exists", /case "chat":/.test(src("src/components/kit.tsx")));

const acct = src("src/components/AccountProfileMenu.tsx");
ok("Account drawer has a History row (/history)", /href="\/history" onClick=\{closeDrawer\}/.test(acct));
ok("Account drawer keeps the Payments / Betting history links", acct.includes('href="/history#payments"') && acct.includes('href="/history#bets"'));
ok("Account drawer History label in English and Amharic", /allHistory: "History"/.test(acct) && /allHistory: "ታሪክ"/.test(acct));

for (const h of ["home", "sports", "games", "wallet", "support", "history"]) ok(`a page exists for /${h}`, existsSync(url(`app/${h}/page.tsx`)));
ok("support page is for signed-in customers only", /useGuard\(\["customer"\]\)/.test(src("app/support/page.tsx")));
ok("History page still guards customers", /useGuard\(\["customer"\]\)/.test(src("app/history/page.tsx")));

const chatSrc = src("src/components/support/SupportChat.tsx") + src("src/components/support/SupportInbox.tsx") + src("src/lib/useSupportBadge.ts");
const paths = [...chatSrc.matchAll(/api\(\s*[`"']([^`"'$?]*)/g)].map((m) => m[1]);
ok("every API call of the chat screens is under /support/", paths.length >= 8 && paths.every((p) => p.startsWith("/support/")));
ok("customer chat only uses /support/my/*", [...src("src/components/support/SupportChat.tsx").matchAll(/api\(\s*[`"']([^`"'$?]*)/g)].every((m) => m[1].startsWith("/support/my/")));
ok("staff inbox only uses /support/staff/*", [...src("src/components/support/SupportInbox.tsx").matchAll(/api\(\s*[`"']([^`"'$?]*)/g)].every((m) => m[1].startsWith("/support/staff/")));
ok("polling pauses when hidden or offline", /document\.hidden/.test(src("src/lib/usePoll.ts")) && /navigator\.onLine/.test(src("src/lib/usePoll.ts")) && /visibilitychange/.test(src("src/lib/usePoll.ts")));
ok("staff dashboards have a Support tab", /SupportInbox/.test(src("src/components/dashboards/AgentDashboard.tsx")) && /SupportInbox/.test(src("src/components/dashboards/SubAdminDashboard.tsx")));

// EN / AM / OM must have exactly the same keys (a missing translation would silently fall back to English).
const i18n = src("src/lib/supportI18n.ts");
const keys = (name: string) => {
  const m = new RegExp(`const ${name}: Dict = \\{([\\s\\S]*?)\\n\\};`).exec(i18n);
  return new Set([...(m?.[1] ?? "").matchAll(/([A-Za-z_][A-Za-z0-9_]*): "/g)].map((x) => x[1]));
};
for (const [a, b, c, label] of [["en", "am", "om", "UI"], ["quickEn", "quickAm", "quickOm", "quick-reply"], ["botEn", "botAm", "botOm", "bot line"]] as const) {
  const A = keys(a), B = keys(b), C = keys(c);
  const same = A.size > 5 && [...A].every((k) => B.has(k) && C.has(k)) && A.size === B.size && A.size === C.size;
  ok(`${label} strings: English, Amharic and Afaan Oromo have the same ${A.size} keys`, same);
}

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
