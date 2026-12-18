import { Router } from "express";
import { z } from "zod";
import { HttpError, pool, withTx } from "../db.js";
import * as G from "./play.js";
import * as E from "./engine.js";
import * as A from "./arcade.js";
import * as AG from "./arcadePlay.js";
import * as RC from "./roadCross.js";
import * as RP from "./roadCrossPlay.js";
import * as PG from "./pokerPlay.js";
import { isPokerGame, minRtp } from "./poker.js";
import { cached } from "../cache.js";
import { logAdminAudit } from "../audit.js";

const amount = z.number().positive().multipleOf(0.01);
const idem = z.string().min(8).max(64).optional();
const roundId = z.object({ roundId: z.string().uuid() });
const uid = (req: any): string => req.user.id;

export const gamesRouter = Router(); // customers only (checked in index.ts)

// Kill switches. GAMES_ENABLED=false turns every game off; DISABLED_GAMES="crash,mines" turns off single games.
const off = new Set((process.env.DISABLED_GAMES ?? "").split(",").map((s) => s.trim()).filter(Boolean));
gamesRouter.use((req, res, next) => {
  const g = req.path.split("/")[1];
  if (process.env.GAMES_ENABLED === "false" || (g && off.has(g)))
    return res.status(503).json({ error: "Games are temporarily unavailable", code: "GAMES_DISABLED" });
  next();
});

// Unfinished crash / mines / hilo rounds, so the page can continue after a reload.
gamesRouter.get("/active", async (req, res) => res.json(await G.activeRounds(uid(req))));
gamesRouter.get("/history", async (req, res) => {
  const limit = z.coerce.number().int().min(1).max(50).default(20).parse(req.query.limit ?? 20);
  res.json(await G.recentHistory(uid(req), limit));
});

// Game list. RTP is only shown when the super admin turns "show_rtp" on.
gamesRouter.get("/", async (_req, res) => {
  const q = await cached("games", 30_000, () => pool.query("select game_id, min_bet, max_bet, show_rtp, rtp from game_settings order by game_id"));
  res.json(q.rows.map((g) => ({ id: g.game_id, minBet: g.min_bet, maxBet: g.max_bet, ...(g.show_rtp ? { rtp: g.rtp } : {}) })));
});

// Read-only odds for the two-dice screen. A pick covers 3 faces (Odd/Even) or 1 face (exact), so every selection has
// ways = 1, 3 or 9 out of 36 and only three multipliers exist. The page loads this small table once and looks the
// multiplier up, so what it shows is what POST /dice pays. Same engine maths as play (E.twoDiceMultiplier), no wallet access.
async function diceOddsInfo() {
  const [games, limits] = await Promise.all([
    cached("games", 30_000, () => pool.query("select game_id, min_bet, max_bet, show_rtp, rtp from game_settings order by game_id")),
    cached("risk_limits_payout", 30_000, () => pool.query("select key, value from risk_limits where key in ('max_bet','max_payout_per_bet')")),
  ]);
  const row = games.rows.find((g: any) => g.game_id === "dice");
  if (!row) throw new HttpError(404, "Game not found");
  const maxPayout = Number(limits.rows.find((x: any) => x.key === "max_payout_per_bet")?.value);
  return { rtp: Number(row.rtp), maxPayout: Number.isFinite(maxPayout) && maxPayout > 0 ? maxPayout : undefined };
}
gamesRouter.get("/dice/odds", async (_req, res) => {
  const { rtp, maxPayout } = await diceOddsInfo();
  res.set("Cache-Control", "private, max-age=30");
  res.json({
    multipliers: { "1": E.twoDiceMultiplier(rtp, 1), "3": E.twoDiceMultiplier(rtp, 3), "9": E.twoDiceMultiplier(rtp, 9) },
    ...(maxPayout !== undefined ? { maxPayout } : {}),
  });
});

// Old slider quote. Only for a web build deployed before the two-dice release; remove it once that build is gone.
gamesRouter.get("/dice/quote", async (req, res) => {
  const q = z.object({
    target: z.coerce.number().int().min(2).max(98),
    over: z.enum(["true", "false"]),
  }).parse(req.query);
  const over = q.over === "true";
  const { rtp, maxPayout } = await diceOddsInfo();
  const target = q.target * 100; // same scaling as the old POST /dice
  res.set("Cache-Control", "private, max-age=30");
  res.json({
    multiplier: E.diceMultiplier(rtp, target, over),
    chance: (over ? (10000 - target) / 10000 : target / 10000) * 100,
    ...(maxPayout !== undefined ? { maxPayout } : {}),
  });
});

// Two dice: the server rolls both dice. The player only sends a pick per die: "odd", "even" or an exact face 1-6.
// (The old body { target, over } is still accepted until the old web build is gone.)
const dicePick = z.union([z.enum(["odd", "even"]), z.number().int().min(1).max(6)]);
gamesRouter.post("/dice", async (req, res) => {
  if (req.body && req.body.pick1 !== undefined) {
    const b = z.object({ amount, pick1: dicePick, pick2: dicePick, idempotencyKey: idem }).parse(req.body);
    // playInstant -> E.dice(rtp, params.target, params.over): a selection object in `target` selects the two-dice game.
    res.json(await G.playInstant(uid(req), "dice", b.amount, { target: { pick1: b.pick1, pick2: b.pick2 }, over: false }, b.idempotencyKey));
    return;
  }
  const b = z.object({ amount, target: z.number().int().min(2).max(98), over: z.boolean(), idempotencyKey: idem }).parse(req.body);
  res.json(await G.playInstant(uid(req), "dice", b.amount, { target: b.target * 100, over: b.over }, b.idempotencyKey));
});
gamesRouter.post("/coinflip", async (req, res) => {
  const b = z.object({ amount, pick: z.enum(["heads", "tails"]), idempotencyKey: idem }).parse(req.body);
  res.json(await G.playInstant(uid(req), "coinflip", b.amount, { pick: b.pick }, b.idempotencyKey));
});
gamesRouter.post("/wheel", async (req, res) => {
  const b = z.object({ amount, idempotencyKey: idem }).parse(req.body);
  res.json(await G.playInstant(uid(req), "wheel", b.amount, {}, b.idempotencyKey));
});
// Plinko: no rows/risk = the original 10-row board. rows (8 | 12 | 16) and risk (low | med | high) pick a board; sending only one
// of them uses the default for the other (12 rows, med).
const plinkoRows = z.union([z.literal(8), z.literal(12), z.literal(16)]);
const plinkoRisk = z.enum(E.PLINKO_RISKS);
gamesRouter.get("/plinko/odds", async (req, res) => {
  const q = z.object({ rows: z.coerce.number().pipe(plinkoRows), risk: plinkoRisk }).parse(req.query);
  const { rtp, maxPayout } = await arcadeInfo("plinko");
  res.set("Cache-Control", "private, max-age=30");
  res.json({ rows: q.rows, risk: q.risk, slots: E.plinkoTableFor(rtp, q.rows, q.risk).map((x) => x.m), ...(maxPayout !== undefined ? { maxPayout } : {}) });
});
gamesRouter.post("/plinko", async (req, res) => {
  const b = z.object({ amount, rows: plinkoRows.optional(), risk: plinkoRisk.optional(), idempotencyKey: idem }).parse(req.body);
  const params = b.rows !== undefined || b.risk !== undefined ? { rows: b.rows ?? 12, risk: b.risk ?? "med" } : {};
  res.json(await G.playInstant(uid(req), "plinko", b.amount, params, b.idempotencyKey));
});
gamesRouter.post("/multi-hot-5", async (req, res) => {
  const b = z.object({ amount, idempotencyKey: idem }).parse(req.body);
  res.json(await G.playInstant(uid(req), "multi-hot-5", b.amount, {}, b.idempotencyKey));
});
// Foxy Hot 20: 5 reels x 3 rows, 20 fixed paylines, fox Wild. The server draws all 15 cells, evaluates every line and settles the payout
// like every instant game (same wallet, idempotency key and HMAC round proof). Kill switch: DISABLED_GAMES="foxy-hot-20".
gamesRouter.get("/foxy-hot-20/paytable", async (_req, res) => {
  const { rtp, maxPayout } = await arcadeInfo("foxy-hot-20");
  res.set("Cache-Control", "private, max-age=30");
  res.json({ symbols: E.FOXY_SYMBOLS, lines: E.FOXY_LINES, paytable: E.foxyHotTable(rtp), ...(maxPayout !== undefined ? { maxPayout } : {}) });
});
gamesRouter.post("/foxy-hot-20", async (req, res) => {
  const b = z.object({ amount, idempotencyKey: idem }).parse(req.body);
  res.json(await G.playInstant(uid(req), "foxy-hot-20", b.amount, {}, b.idempotencyKey));
});

gamesRouter.post("/crash/start", async (req, res) => {
  const b = z.object({ amount, idempotencyKey: idem }).parse(req.body);
  res.json(await G.crashStart(uid(req), b.amount, b.idempotencyKey));
});
gamesRouter.get("/crash/live", async (req, res) => res.json(await G.crashLive(uid(req))));
gamesRouter.post("/crash/status", async (req, res) => res.json(await G.crashStatus(uid(req), roundId.parse(req.body).roundId)));
gamesRouter.post("/crash/cashout", async (req, res) => res.json(await G.crashCashout(uid(req), roundId.parse(req.body).roundId)));

// Read-only payout curve for the mine-count picker: multiplier after 1, 2, ... safe picks at the live RTP.
gamesRouter.get("/mines/odds", async (req, res) => {
  const q = z.object({ mines: z.coerce.number().int().min(1).max(24) }).parse(req.query);
  const { rtp, maxPayout } = await arcadeInfo("mines");
  res.set("Cache-Control", "private, max-age=30");
  res.json({ mines: q.mines, tiles: E.MINES_TILES, steps: E.minesCurve(rtp, q.mines), ...(maxPayout !== undefined ? { maxPayout } : {}) });
});
gamesRouter.post("/mines/start", async (req, res) => {
  const b = z.object({ amount, mines: z.number().int().min(1).max(24), idempotencyKey: idem }).parse(req.body);
  res.json(await G.minesStart(uid(req), b.amount, b.mines, b.idempotencyKey));
});
gamesRouter.post("/mines/pick", async (req, res) => {
  const b = roundId.extend({ tile: z.number().int().min(0).max(24) }).parse(req.body);
  res.json(await G.minesPick(uid(req), b.roundId, b.tile));
});
gamesRouter.post("/mines/cashout", async (req, res) => res.json(await G.minesCashout(uid(req), roundId.parse(req.body).roundId)));

// ---------------------------------------------------------------------------------------------
// Arcade games: Limbo, Hi-Lo, Rock Paper Scissors, Keno, Scratch. All randomness, odds and payouts are decided on the server.
// Same rules as every other game: idempotencyKey = safe retry, kill switch via DISABLED_GAMES="limbo,hilo,rps,keno,scratch,tank,roadcross,towers".
// ---------------------------------------------------------------------------------------------

// Read-only quote data (settings only, no wallet access). Cached like the dice odds.
async function arcadeInfo(game: string) {
  const [games, limits] = await Promise.all([
    cached("games", 30_000, () => pool.query("select game_id, min_bet, max_bet, show_rtp, rtp from game_settings order by game_id")),
    cached("risk_limits_payout", 30_000, () => pool.query("select key, value from risk_limits where key in ('max_bet','max_payout_per_bet')")),
  ]);
  const row = games.rows.find((g: any) => g.game_id === game);
  if (!row) throw new HttpError(404, "Game not found");
  const maxPayout = Number(limits.rows.find((x: any) => x.key === "max_payout_per_bet")?.value);
  return { rtp: Number(row.rtp), maxPayout: Number.isFinite(maxPayout) && maxPayout > 0 ? maxPayout : undefined };
}

// Limbo: target 1.10x - 100x. The server rolls a multiplier; the bet wins if the roll is >= the target and pays the target.
const limboTarget = z.number().min(A.LIMBO_MIN).max(A.LIMBO_MAX).multipleOf(0.01);
gamesRouter.get("/limbo/quote", async (req, res) => {
  const q = z.object({ target: z.coerce.number().min(A.LIMBO_MIN).max(A.LIMBO_MAX).multipleOf(0.01) }).parse(req.query);
  const { rtp, maxPayout } = await arcadeInfo("limbo");
  res.set("Cache-Control", "private, max-age=30");
  res.json({ multiplier: q.target, chance: A.limboChance(rtp, q.target), ...(maxPayout !== undefined ? { maxPayout } : {}) });
});
gamesRouter.post("/limbo", async (req, res) => {
  const b = z.object({ amount, target: limboTarget, idempotencyKey: idem }).parse(req.body);
  res.json(await AG.playLimbo(uid(req), b.amount, b.target, b.idempotencyKey));
});

// Rock Paper Scissors: win pays the win multiplier (1.90x at the default setting), a tie returns the stake (push), a loss pays 0.
gamesRouter.get("/rps/odds", async (_req, res) => {
  const { rtp, maxPayout } = await arcadeInfo("rps");
  res.set("Cache-Control", "private, max-age=30");
  res.json({ winMultiplier: A.rpsWinMultiplier(rtp), tieMultiplier: 1, lossMultiplier: 0, ...(maxPayout !== undefined ? { maxPayout } : {}) });
});
gamesRouter.post("/rps", async (req, res) => {
  const b = z.object({ amount, pick: z.enum(A.RPS_PICKS), idempotencyKey: idem }).parse(req.body);
  res.json(await AG.playRps(uid(req), b.amount, b.pick, b.idempotencyKey));
});

// Keno: pick 1 - 10 different numbers from 1 - 40. With risk=classic|low|high the server draws 20 numbers and pays from that risk's
// paytable; without risk it plays the original game (10 drawn). The paytable depends on how many numbers were picked.
const kenoPicks = z.array(z.number().int().min(1).max(A.KENO_POOL)).min(1).max(A.KENO_MAX_PICKS)
  .refine((p) => new Set(p).size === p.length, "Pick different numbers");
const kenoRisk = z.enum(A.KENO_RISKS);
gamesRouter.get("/keno/odds", async (req, res) => {
  const q = z.object({ risk: kenoRisk.optional() }).parse(req.query);
  const { rtp, maxPayout } = await arcadeInfo("keno");
  const tables: Record<string, { hits: number; multiplier: number; chance: number }[]> = {};
  for (let n = 1; n <= A.KENO_MAX_PICKS; n++) {
    const t = q.risk ? A.kenoPaytableV2(rtp, n, q.risk) : A.kenoPaytable(rtp, n);
    tables[String(n)] = t.map((multiplier, hits) => ({ hits, multiplier, chance: (q.risk ? A.kenoHitChanceV2(n, hits) : A.kenoHitChance(n, hits)) * 100 }));
  }
  res.set("Cache-Control", "private, max-age=30");
  res.json({
    pool: A.KENO_POOL, drawn: q.risk ? A.KENO_DRAWN_V2 : A.KENO_DRAWN, maxPicks: A.KENO_MAX_PICKS,
    ...(q.risk ? { risk: q.risk } : {}), risks: A.KENO_RISKS, tables, ...(maxPayout !== undefined ? { maxPayout } : {}),
  });
});
gamesRouter.post("/keno", async (req, res) => {
  const b = z.object({ amount, picks: kenoPicks, risk: kenoRisk.optional(), idempotencyKey: idem }).parse(req.body);
  res.json(await AG.playKeno(uid(req), b.amount, b.picks, b.idempotencyKey, b.risk));
});

// Scratch: a 3 x 3 card, three equal symbols win that symbol's prize. The prize list is fixed, only the win chances follow the RTP.
gamesRouter.get("/scratch/odds", async (_req, res) => {
  const { rtp, maxPayout } = await arcadeInfo("scratch");
  const chances = A.scratchChances(rtp);
  res.set("Cache-Control", "private, max-age=30");
  res.json({
    cells: A.SCRATCH_CELLS,
    prizes: A.SCRATCH_SYMBOLS.map((symbol, i) => ({ symbol, multiplier: A.SCRATCH_PRIZES[i], chance: chances[i]! * 100 })),
    winChance: chances.reduce((s, c) => s + c, 0) * 100,
    ...(maxPayout !== undefined ? { maxPayout } : {}),
  });
});
gamesRouter.post("/scratch", async (req, res) => {
  const b = z.object({ amount, idempotencyKey: idem }).parse(req.body);
  res.json(await AG.playScratch(uid(req), b.amount, b.idempotencyKey));
});

// Hi-Lo: start deals the first card. guess = higher | lower | equal | skip. cashout settles at the current multiplier.
// An unfinished round shows up in GET /games/active so the page can continue after a reload.
gamesRouter.post("/hilo/start", async (req, res) => {
  const b = z.object({ amount, idempotencyKey: idem }).parse(req.body);
  res.json(await AG.hiloStart(uid(req), b.amount, b.idempotencyKey));
});
gamesRouter.post("/hilo/guess", async (req, res) => {
  const b = roundId.extend({ action: z.enum(["higher", "lower", "equal", "skip"]), idempotencyKey: idem }).parse(req.body);
  res.json(await AG.hiloGuess(uid(req), b.roundId, b.action, b.idempotencyKey));
});
gamesRouter.post("/hilo/cashout", async (req, res) => {
  const b = roundId.extend({ idempotencyKey: idem }).parse(req.body);
  res.json(await AG.hiloCashout(uid(req), b.roundId, b.idempotencyKey));
});

// Tank: start a round, advance stage by stage (1 - 15) or cash out. The server rolls every stage from the round seed.
gamesRouter.get("/tank/config", async (_req, res) => {
  const { rtp, maxPayout } = await arcadeInfo("tank");
  res.set("Cache-Control", "private, max-age=30");
  res.json({ stages: A.TANK_STAGES, ladder: A.tankLadder(rtp), ...(maxPayout !== undefined ? { maxPayout } : {}) });
});
gamesRouter.post("/tank/start", async (req, res) => {
  const b = z.object({ amount, idempotencyKey: idem }).parse(req.body);
  res.json(await AG.tankStart(uid(req), b.amount, b.idempotencyKey));
});
gamesRouter.post("/tank/advance", async (req, res) => {
  const b = roundId.extend({ idempotencyKey: idem }).parse(req.body);
  res.json(await AG.tankAdvance(uid(req), b.roundId, b.idempotencyKey));
});
gamesRouter.post("/tank/cashout", async (req, res) => {
  const b = roundId.extend({ idempotencyKey: idem }).parse(req.body);
  res.json(await AG.tankCashout(uid(req), b.roundId, b.idempotencyKey));
});

// Road Cross: pick a risk level, start, then cross lane by lane (1 - 20) or cash out. The server rolls every lane from the round seed.
// Kill switch: DISABLED_GAMES="roadcross".
gamesRouter.get("/roadcross/config", async (_req, res) => {
  const { rtp, maxPayout } = await arcadeInfo("roadcross");
  res.set("Cache-Control", "private, max-age=30");
  res.json({ lanes: RC.ROAD_LANES, risks: RC.ROAD_RISKS, ladders: RC.roadLadders(rtp), ...(maxPayout !== undefined ? { maxPayout } : {}) });
});
gamesRouter.post("/roadcross/start", async (req, res) => {
  const b = z.object({ amount, risk: z.enum(RC.ROAD_RISKS), idempotencyKey: idem }).parse(req.body);
  res.json(await RP.roadStart(uid(req), b.amount, b.risk, b.idempotencyKey));
});
gamesRouter.post("/roadcross/advance", async (req, res) => {
  const b = roundId.extend({ idempotencyKey: idem }).parse(req.body);
  res.json(await RP.roadAdvance(uid(req), b.roundId, b.idempotencyKey));
});
gamesRouter.post("/roadcross/cashout", async (req, res) => {
  const b = roundId.extend({ idempotencyKey: idem }).parse(req.body);
  res.json(await RP.roadCashout(uid(req), b.roundId, b.idempotencyKey));
});

// ---------------------------------------------------------------------------------------------
// House-Banked Poker: deal, then one decision. The path segment is the game id, so DISABLED_GAMES="pai_gow_poker" works.
// ---------------------------------------------------------------------------------------------
for (const game of ["three_card_poker", "pai_gow_poker"] as const) {
  gamesRouter.get(`/${game}/odds`, async (_req, res) => {
    const { rtp, maxPayout } = await arcadeInfo(game);
    res.set("Cache-Control", "private, max-age=30");
    res.json({ ...PG.pokerOdds(game, rtp), ...(maxPayout !== undefined ? { maxPayout } : {}) });
  });
  gamesRouter.post(`/${game}/deal`, async (req, res) => {
    const b = z.object({ amount, idempotencyKey: idem }).parse(req.body);
    res.json(await PG.pokerDeal(uid(req), game, b.amount, b.idempotencyKey));
  });
  gamesRouter.post(`/${game}/fold`, async (req, res) => {
    const b = roundId.extend({ idempotencyKey: idem }).parse(req.body);
    res.json(await PG.pokerFold(uid(req), game, b.roundId, b.idempotencyKey));
  });
}
gamesRouter.post("/three_card_poker/play", async (req, res) => {
  const b = roundId.extend({ idempotencyKey: idem }).parse(req.body);
  res.json(await PG.threeCardPlay(uid(req), b.roundId, b.idempotencyKey));
});
// low = positions (0-6) of the two cards in the front hand.
const lowCards = z.array(z.number().int().min(0).max(6)).length(2).refine((a) => a[0] !== a[1], "Pick two different cards");
gamesRouter.post("/pai_gow_poker/set", async (req, res) => {
  const b = roundId.extend({ low: lowCards, idempotencyKey: idem }).parse(req.body);
  res.json(await PG.paiGowSet(uid(req), b.roundId, b.low, b.idempotencyKey));
});
gamesRouter.post("/pai_gow_poker/house-way", async (req, res) => {
  const b = roundId.extend({ idempotencyKey: idem }).parse(req.body);
  res.json(await PG.paiGowHouseWay(uid(req), b.roundId, b.idempotencyKey));
});

// Towers: start a round with a difficulty, pick one tile per row (8 rows) or cash out. The server draws every trap from the round seed.
const towersLevel = z.enum(A.TOWERS_LEVEL_IDS);
gamesRouter.get("/towers/config", async (_req, res) => {
  const { rtp, maxPayout } = await arcadeInfo("towers");
  res.set("Cache-Control", "private, max-age=30");
  res.json({
    rows: A.TOWERS_ROWS,
    levels: Object.fromEntries(A.TOWERS_LEVEL_IDS.map((id) => [id, { ...A.TOWERS_LEVELS[id], ladder: A.towersLadder(rtp, id) }])),
    ...(maxPayout !== undefined ? { maxPayout } : {}),
  });
});
gamesRouter.post("/towers/start", async (req, res) => {
  const b = z.object({ amount, level: towersLevel, idempotencyKey: idem }).parse(req.body);
  res.json(await AG.towersStart(uid(req), b.amount, b.level, b.idempotencyKey));
});
gamesRouter.post("/towers/pick", async (req, res) => {
  const b = roundId.extend({ tile: z.number().int().min(0).max(9), idempotencyKey: idem }).parse(req.body);
  res.json(await AG.towersPick(uid(req), b.roundId, b.tile, b.idempotencyKey));
});
gamesRouter.post("/towers/cashout", async (req, res) => {
  const b = roundId.extend({ idempotencyKey: idem }).parse(req.body);
  res.json(await AG.towersCashout(uid(req), b.roundId, b.idempotencyKey));
});

// Re-derives a finished mines / limbo / hilo / rps / keno / scratch / tank / roadcross / poker round from its revealed seed and checks the HMAC proof.
gamesRouter.get("/verify/:roundId", async (req, res) => {
  const { roundId: id } = z.object({ roundId: z.string().uuid() }).parse(req.params);
  res.json(await AG.verifyArcadeRound(uid(req), id));
});

// Super admin: change a game's settings. Every change is logged with a reason.
export const adminGamesRouter = Router();
adminGamesRouter.get("/", async (_req, res) => {
  const q = await pool.query("select game_id, rtp, show_rtp, min_bet, max_bet, reason, updated_at from game_settings order by game_id");
  res.json(q.rows.map((g) => ({ ...g, house_edge: (100 - Number(g.rtp)).toFixed(2) })));
});
// Super admin: the Tank winner return percentage (the game's RTP), 50 - 100 inclusive. Anything below 50 or above 100 is rejected with 400
// (and the database CHECK on game_settings.rtp refuses it as well). The change is audited with the previous value and a reason, and it only
// applies to rounds started afterwards: an open round keeps the percent it started with (game_rounds.rtp_used).
adminGamesRouter.get("/tank/payout", async (_req, res) => {
  const q = await pool.query("select rtp, updated_by, reason, updated_at from game_settings where game_id = 'tank'");
  if (!q.rowCount) throw new HttpError(404, "Game not found");
  res.json({ payoutPercent: Number(q.rows[0].rtp), min: A.TANK_PAYOUT_MIN, max: A.TANK_PAYOUT_MAX, updatedBy: q.rows[0].updated_by, reason: q.rows[0].reason, updatedAt: q.rows[0].updated_at });
});
adminGamesRouter.put("/tank/payout", async (req, res) => {
  const b = z.object({
    payoutPercent: z.number({ error: (iss) => (iss.input === undefined ? "payoutPercent is required" : "payoutPercent must be a number") }),
    reason: z.string().trim().min(3).max(200),
  }).parse(req.body);
  let percent: number;
  try { percent = A.tankPayoutPercent(b.payoutPercent); }
  catch (e: any) { throw new HttpError(400, e.message, "INVALID_PAYOUT_PERCENT"); }

  const out = await withTx(async (c) => {
    const prev = await c.query(
      "select game_id, rtp, show_rtp, min_bet, max_bet, reason from game_settings where game_id = 'tank' for update");
    if (!prev.rowCount) throw new HttpError(404, "Game not found");
    const after = (await c.query(
      `update game_settings set rtp=$1, reason=$2, updated_by=$3, updated_at=now()
       where game_id='tank'
       returning game_id, rtp, show_rtp, min_bet, max_bet, reason`,
      [percent, b.reason, uid(req)],
    )).rows[0];
    await c.query("insert into audit_log(actor, action, details) values ($1,'game_settings',$2)",
      [uid(req), JSON.stringify({ game: "tank", payoutPercent: percent, previousPayoutPercent: Number(prev.rows[0].rtp), reason: b.reason })]);
    await logAdminAudit(c, {
      actorId: uid(req),
      actorRole: req.user!.role,
      action: "update_tank_payout_percent",
      targetId: "tank",
      beforeState: prev.rows[0],
      afterState: after,
    });
    return { previous: Number(prev.rows[0].rtp), current: Number(after.rtp) };
  });
  res.json({ ok: true, payoutPercent: out.current, previousPayoutPercent: out.previous });
});
adminGamesRouter.put("/:id", async (req, res) => {
  const b = z.object({
    rtp: z.number().min(50).max(100),
    showRtp: z.boolean(),
    minBet: z.number().positive(),
    maxBet: z.number().positive(),
    reason: z.string().min(3).max(200),
  }).parse(req.body);
  if (b.minBet > b.maxBet) throw new HttpError(400, "minBet cannot exceed maxBet");
  // The poker paytables are fixed: below this RTP a winning hand would have to pay less than its stake.
  const gid = String(req.params.id);
  if (isPokerGame(gid) && b.rtp < minRtp(gid)) throw new HttpError(400, `RTP for this game cannot be below ${minRtp(gid)}`);

  await withTx(async (c) => {
    const prev = await c.query(
      "select game_id, rtp, show_rtp, min_bet, max_bet, reason from game_settings where game_id = $1 for update",
      [req.params.id],
    );
    if (!prev.rowCount) throw new HttpError(404, "Game not found");
    const after = (await c.query(
      `update game_settings set rtp=$2, show_rtp=$3, min_bet=$4, max_bet=$5, reason=$6, updated_by=$7, updated_at=now()
       where game_id=$1
       returning game_id, rtp, show_rtp, min_bet, max_bet, reason`,
      [req.params.id, b.rtp, b.showRtp, b.minBet, b.maxBet, b.reason, uid(req)],
    )).rows[0];
    await c.query("insert into audit_log(actor, action, details) values ($1,'game_settings',$2)",
      [uid(req), JSON.stringify({ game: req.params.id, ...b })]);
    await logAdminAudit(c, {
      actorId: uid(req),
      actorRole: req.user!.role,
      action: "update_game_settings",
      targetId: req.params.id,
      beforeState: prev.rows[0],
      afterState: after,
    });
  });
  res.json({ ok: true });
});
