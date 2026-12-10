import { Router } from "express";
import { z } from "zod";
import { HttpError, pool, withTx } from "../db.js";
import * as G from "./play.js";
import { floor2 } from "./engine.js";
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

// Read-only quote for the dice screen: the multiplier (and capped max payout) a win would pay right now.
// The page asks here instead of knowing the RTP itself, so what the player sees is what POST /dice will pay.
// Same formula as engine.dice(): floor2(rtp / 100 / p). It never touches wallets, rounds or the ledger.
// If the multiplier maths in engine.dice() ever changes, change it here too.
gamesRouter.get("/dice/quote", async (req, res) => {
  const q = z.object({
    target: z.coerce.number().int().min(2).max(98),
    over: z.enum(["true", "false"]),
  }).parse(req.query);
  const over = q.over === "true";
  const [games, limits] = await Promise.all([
    cached("games", 30_000, () => pool.query("select game_id, min_bet, max_bet, show_rtp, rtp from game_settings order by game_id")),
    cached("risk_limits_payout", 30_000, () => pool.query("select key, value from risk_limits where key in ('max_bet','max_payout_per_bet')")),
  ]);
  const row = games.rows.find((g: any) => g.game_id === "dice");
  if (!row) throw new HttpError(404, "Game not found");
  const target = q.target * 100; // same scaling as POST /dice
  const p = over ? (10000 - target) / 10000 : target / 10000;
  const maxPayout = Number(limits.rows.find((x: any) => x.key === "max_payout_per_bet")?.value);
  res.set("Cache-Control", "private, max-age=30");
  res.json({
    multiplier: floor2(Number(row.rtp) / 100 / p),
    chance: p * 100,
    ...(Number.isFinite(maxPayout) && maxPayout > 0 ? { maxPayout } : {}),
  });
});

gamesRouter.post("/dice", async (req, res) => {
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

gamesRouter.post("/mines/start", async (req, res) => {
  const b = z.object({ amount, mines: z.number().int().min(1).max(24), idempotencyKey: idem }).parse(req.body);
  res.json(await G.minesStart(uid(req), b.amount, b.mines, b.idempotencyKey));
});
gamesRouter.post("/mines/pick", async (req, res) => {
  const b = roundId.extend({ tile: z.number().int().min(0).max(24) }).parse(req.body);
  res.json(await G.minesPick(uid(req), b.roundId, b.tile));
});
gamesRouter.post("/mines/cashout", async (req, res) => res.json(await G.minesCashout(uid(req), roundId.parse(req.body).roundId)));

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
