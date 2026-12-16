// Run: npm run test:art
// Locks the 12 illustrated games together. One id per game drives its art file, title, route, tab, badge and favorite, so a logo can
// never end up on the wrong game, an image path can never break, and the art stays small enough for 2G/EDGE.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { ART_GAME_IDS, ART_VERSION, CATS, GAME_META, artSrc } from "../src/components/games/gameCatalog.ts";

const url = (p: string) => new URL("../" + p, import.meta.url);
const read = (p: string): string => readFileSync(url(p), "utf8");
const bin = (p: string): Buffer => readFileSync(url(p));

let fails = 0;
const ok = (name: string, fn: () => void) => {
  try { fn(); console.log("PASS " + name); } catch (e) { fails++; console.log("FAIL " + name + "\n     " + (e as Error).message.split("\n")[0]); }
};

// The contract: lobby order, English title (ui.tsx), the art you must see, the tab, the badge.
const GAMES = [
  { id: "multi-hot-5", title: "Multi Hot 5", art: "fiery 777 / 5 / fruit slot", cat: "instant", badge: "hot" },
  { id: "dice", title: "Dice", art: "two dice", cat: "luck", badge: undefined },
  { id: "coinflip", title: "Coinflip", art: "gold crown coin", cat: "luck", badge: "popular" },
  { id: "wheel", title: "Wheel", art: "colorful prize wheel", cat: "luck", badge: undefined },
  { id: "plinko", title: "Plinko", art: "peg board with dropping balls", cat: "luck", badge: "popular" },
  { id: "crash", title: "Crash", art: "rocket and rising multiplier graph", cat: "crash", badge: "hot" },
  { id: "mines", title: "Mines", art: "bomb / skull / flag", cat: "instant", badge: undefined },
  { id: "limbo", title: "Limbo", art: "astronaut / multiplier ladder", cat: "crash", badge: undefined },
  { id: "hilo", title: "Hi-Lo", art: "A / K cards with up-down arrows", cat: "cards", badge: undefined },
  { id: "rps", title: "Rock Paper Scissors", art: "rock, paper, scissors hands", cat: "luck", badge: undefined },
  { id: "keno", title: "Keno", art: "numbered lottery balls", cat: "instant", badge: undefined },
  { id: "scratch", title: "Scratch", art: "scratch card, star and coin", cat: "instant", badge: "new" },
] as const;
const IDS: string[] = GAMES.map((g) => g.id);

ok("catalog lists exactly the 12 games in lobby order", () => assert.deepEqual([...ART_GAME_IDS], IDS));

// ---------------------------------------------------------------- art files
const dir = "public/images/games";
const files = readdirSync(url(dir)).sort();
ok("art folder holds exactly one webp per game, nothing missing, nothing stray", () => assert.deepEqual(files, IDS.map((i) => i + ".webp").sort()));

function webpSize(b: Buffer): { w: number; h: number } {
  assert.equal(b.toString("latin1", 0, 4), "RIFF", "not a RIFF file");
  assert.equal(b.toString("latin1", 8, 12), "WEBP", "not WebP");
  const kind = b.toString("latin1", 12, 16);
  if (kind === "VP8 ") return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
  if (kind === "VP8L") { const v = b.readUInt32LE(21); return { w: (v & 0x3fff) + 1, h: ((v >> 14) & 0x3fff) + 1 }; }
  if (kind === "VP8X") return { w: b.readUIntLE(24, 3) + 1, h: b.readUIntLE(27, 3) + 1 };
  throw new Error("unknown WebP chunk " + kind);
}

const hashes: string[] = [];
for (const g of GAMES) {
  const rel = `${dir}/${g.id}.webp`;
  const b = bin(rel);
  hashes.push(createHash("sha1").update(b).digest("hex"));
  ok(`${g.id}: valid WebP, 2G-friendly size, tile-shaped (${g.art})`, () => {
    const { w, h } = webpSize(b);
    assert.ok(b.length >= 1500 && b.length <= 8192, `size ${b.length} B outside 1.5-8 KB`);
    assert.ok(w >= 120 && w <= 256, `width ${w}`);
    assert.ok(w / h > 1.05 && w / h < 1.35, `aspect ${(w / h).toFixed(2)} is not close to the 6:5 tile`);
  });
}
// What the picture SHOWS, not just that a file exists: each game is pinned to the exact file that was checked against that game's own
// title art (hilo.webp must be the Hi-Lo cards, wheel.webp the Wheel, ...). Replace a logo on purpose => update its pin and bump ART_VERSION.
const VERIFIED_ART: Record<string, string> = {
  "multi-hot-5": "e08d6852129f",
  "dice": "0a265b28db32",
  "coinflip": "7912fda7da4f",
  "wheel": "3441ec97a5fc",
  "plinko": "3171db7357ea",
  "crash": "4f7738ccdd6d",
  "mines": "22f910582d68",
  "limbo": "ee2ed9657eb9",
  "hilo": "17feebb75e0d",
  "rps": "8b79fa7a43e0",
  "keno": "71c0d454960e",
  "scratch": "c972c8d110a4",
};
ok("each game's file is the artwork that was verified for that game (no logo on the wrong card)", () => {
  for (const [i, g] of GAMES.entries()) assert.equal((hashes[i] as string).slice(0, 12), VERIFIED_ART[g.id], `${g.id}.webp is not the verified ${g.title} artwork`);
});
ok("no two games share the same artwork (no copy-paste logo)", () => assert.equal(new Set(hashes).size, 12));
ok("ART_VERSION matches the art files (change a logo => bump it, so caches refresh)", () => {
  const fp = createHash("sha1").update(hashes.join("")).digest("hex").slice(0, 8);
  assert.equal(ART_VERSION, fp, `ART_VERSION must be "${fp}"`);
});
ok("every art URL is /images/games/<id>.webp?v=<version>", () => { for (const id of IDS) assert.equal(artSrc(id), `/images/games/${id}.webp?v=${ART_VERSION}`); });

// ---------------------------------------------------------------- catalog: tab and badge per game
for (const g of GAMES) {
  ok(`${g.id}: art on, tab "${g.cat}", badge ${g.badge ?? "none"}`, () => {
    const m = GAME_META[g.id];
    assert.ok(m, "missing GAME_META");
    assert.equal(m.art, true); assert.equal(m.cat, g.cat); assert.equal(m.badge, g.badge);
    assert.ok(m.emoji && m.tone, "fallback emoji/tone missing");
  });
}
ok("tabs are All, Crash, Cards, Dice & Luck, Instant Win and each has games", () => {
  assert.deepEqual([...CATS], ["all", "crash", "cards", "luck", "instant"]);
  for (const c of CATS) if (c !== "all") assert.ok(GAMES.some((g) => g.cat === c), `empty tab ${c}`);
});
ok("badges: HOT = multi-hot-5, crash | POPULAR = coinflip, plinko | NEW = scratch", () => {
  const by = (b: string) => IDS.filter((i) => GAME_META[i]?.badge === b);
  assert.deepEqual(by("hot"), ["multi-hot-5", "crash"]);
  assert.deepEqual(by("popular"), ["coinflip", "plinko"]);
  assert.deepEqual(by("new"), ["scratch"]);
});

// ---------------------------------------------------------------- the screens use the same ids, names and routes
const ids = (src: string, re: RegExp): string[] => [...src.matchAll(re)].map((m) => m[1] as string);

ok("GamesHub game list starts with the same 12 ids (picker and onSelect share them)", () => {
  const hub = read("src/components/games/GamesHub.tsx");
  const block = hub.slice(hub.indexOf("const GAMES = ["), hub.indexOf("] as const;", hub.indexOf("const GAMES = [")));
  assert.deepEqual(ids(block, /\["([a-z0-9_-]+)",/g).slice(0, 12), IDS);
  assert.match(hub, /<GameGrid[^>]*ids=\{GAMES\.map\(\(\[id\]\) => id\)\}[^>]*onSelect=\{choose\}/);
  assert.match(hub, /GAMES\.some\(\(\[id\]\) => id === g\)/, "?g= deep link must be checked against the list");
});
ok("customer dashboard lists the same 12 ids and routes each to its own game", () => {
  const d = read("src/components/dashboards/CustomerDashboard.tsx");
  const m = /const GAME_IDS = \[([^\]]*)\]/.exec(d);
  assert.ok(m, "GAME_IDS not found");
  assert.deepEqual(ids(m[1] as string, /"([a-z0-9_-]+)"/g), IDS);
  assert.match(d, /g === "multi-hot-5" \? "\/games\/multi-hot-5" : `\/games\?g=\$\{g\}`/);
  assert.match(read("app/games/multi-hot-5/page.tsx"), /initialGame="multi-hot-5"/);
});
ok("every game has an English and an Amharic title in ui.tsx, and the English title matches", () => {
  const ui = read("src/ui.tsx");
  for (const g of GAMES) {
    const key = g.id === "multi-hot-5" ? `"multi-hot-5"` : g.id;
    assert.ok(ui.includes(`${key}: "${g.title}"`), `EN title for ${g.id} should be "${g.title}"`);
    const n = [...ui.matchAll(new RegExp(`(?:^|[\\s,{])${key}: "[^"]+"`, "g"))].length;
    assert.ok(n >= 2, `${g.id} needs EN and AM titles (found ${n})`);
  }
});
ok("tile loads art only through artSrc(), lazily, async-decoded, with an emoji fallback instead of a broken image", () => {
  const t = read("src/components/games/GameTile.tsx");
  assert.match(t, /src=\{artSrc\(id\)\}/);
  assert.doesNotMatch(t, /\/images\/games\//, "do not hardcode art paths in the tile");
  assert.match(t, /loading=\{priority \? "eager" : "lazy"\}/); assert.match(t, /decoding="async"/);
  assert.match(t, /onError=\{\(\) => setFailed\(true\)\}/); assert.match(t, /width=\{180\}/); assert.match(t, /height=\{150\}/);
});
ok("tile and grid derive tab, badge and favorite from the same id", () => {
  const t = read("src/components/games/GameTile.tsx"), g = read("src/components/games/GameGrid.tsx");
  assert.match(t, /GAME_META\[id\]/); assert.match(t, /s\[meta\.badge\]/);
  assert.match(g, /GAME_META\[id\]\?\.cat === cat/); assert.match(g, /favs\.includes\(id\)/); assert.match(g, /onFav=\{\(\) => toggle\(id\)\}/);
});

// ---------------------------------------------------------------- favorites storage and caching
function walk(rel: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(url(rel), { withFileTypes: true })) {
    const p = `${rel}/${e.name}`;
    if (e.isDirectory()) out.push(...walk(p)); else if (/\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}
ok("favorites use one private localStorage key, defined once", () => {
  const files2 = [...walk("src"), ...walk("app")];
  const users = files2.filter((f) => read(f).includes("akbet.favGames"));
  assert.deepEqual(users, ["src/components/games/useFavGames.ts"]);
  const hook = read("src/components/games/useFavGames.ts");
  assert.match(hook, /const KEY = "akbet\.favGames\.v1"/);
  assert.equal([...hook.matchAll(/localStorage\.(?:get|set)Item\(KEY/g)].length, 2, "hook must only touch its own KEY");
});
ok("art is cached for a year (URLs are versioned) and the tile CSS is 3 columns with ellipsis names from 320px", () => {
  assert.match(read("public/_headers"), /\/images\/games\/\*\s*\n\s*Cache-Control: public, max-age=31536000, immutable/);
  const css = read("src/components/games/gametiles.css");
  assert.match(css, /repeat\(3, 1fr\)/); assert.match(css, /aspect-ratio: 6 \/ 5/); assert.match(css, /\.gt \{[^}]*min-width: 0/); assert.match(css, /text-overflow: ellipsis/);
  for (const b of ["b-hot", "b-popular", "b-new"]) assert.ok(css.includes("." + b), "missing badge style " + b);
});

console.log(fails ? `\n${fails} FAILED` : "\nall game-art checks passed");
process.exit(fails ? 1 : 0);
