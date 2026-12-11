import { Router } from "express";
import { z } from "zod";
import { HttpError, pool, withTx } from "../db.js";
import * as G from "./play.js";
import * as M from "./mines.js";
import * as E from "./engine.js";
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

// Unfinished crash / mines rounds, so the page can continue after a reload.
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
gamesRouter.post("/plinko", async (req, res) => {
  const b = z.object({ amount, idempotencyKey: idem }).parse(req.body);
  res.json(await G.playInstant(uid(req), "plinko", b.amount, {}, b.idempotencyKey));
});
gamesRouter.post("/multi-hot-5", async (req, res) => {
  const b = z.object({ amount, idempotencyKey: idem }).parse(req.body);
  res.json(await G.playInstant(uid(req), "multi-hot-5", b.amount, {}, b.idempotencyKey));
});

gamesRouter.post("/crash/start", async (req, res) => {
  const b = z.object({ amount, idempotencyKey: idem }).parse(req.body);
  res.json(await G.crashStart(uid(req), b.amount, b.idempotencyKey));
});
gamesRouter.post("/crash/status", async (req, res) => res.json(await G.crashStatus(uid(req), roundId.parse(req.body).roundId)));
gamesRouter.post("/crash/cashout", async (req, res) => res.json(await G.crashCashout(uid(req), roundId.parse(req.body).roundId)));

// Mines: 5x5 grid, 1-24 mines. All logic lives in ./mines.ts (server-authoritative, one DB transaction per call).
gamesRouter.post("/mines/start", async (req, res) => {
  const b = z.object({ amount, mines: z.number().int().min(1).max(24), idempotencyKey: idem }).parse(req.body);
  res.json(await M.minesStart(uid(req), b.amount, b.mines, b.idempotencyKey));
});
gamesRouter.post("/mines/pick", async (req, res) => {
  const b = roundId.extend({ tile: z.number().int().min(0).max(24) }).parse(req.body);
  res.json(await M.minesPick(uid(req), b.roundId, b.tile));
});
gamesRouter.post("/mines/cashout", async (req, res) => res.json(await M.minesCashout(uid(req), roundId.parse(req.body).roundId)));
// Fairness check for a finished round: recomputes the mine layout from the revealed seed. Owner only.
gamesRouter.get("/mines/verify/:roundId", async (req, res) => {
  const id = z.string().uuid().parse(req.params.roundId);
  res.json(await M.minesVerify(uid(req), id));
});

// Super admin: change a game's settings. Every change is logged with a reason.
export const adminGamesRouter = Router();
adminGamesRouter.get("/", async (_req, res) => {
  const q = await pool.query("select game_id, rtp, show_rtp, min_bet, max_bet, reason, updated_at from game_settings order by game_id");
  res.json(q.rows);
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
