import { Router } from "express";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import * as S from "./service.js";
import { cached } from "../cache.js";

const uid = (req: any): string => req.user.id;

// ---------- customers ----------
export const sportsRouter = Router();
sportsRouter.get("/leagues", async (_req, res) => res.json(await cached("leagues", 10_000, () => S.listLeagues())));
sportsRouter.get("/events", async (req, res) =>
  res.json(await (async () => { const lg = z.string().max(60).optional().parse(req.query.league); return cached("events:" + (lg ?? ""), 10_000, () => S.listEvents(lg)); })()));
sportsRouter.post("/bets", async (req, res) => {
  const b = z.object({
    stake: z.number().positive().multipleOf(0.01),
    acceptOddsChange: z.boolean().default(false),
    idempotencyKey: z.string().min(8).max(64).optional(),
    legs: z.array(z.object({
      eventId: z.string().max(80), market: z.enum(["h2h", "dc", "totals"]),
      line: z.number(), selection: z.string().max(10), odds: z.number().positive(),
    })).min(1).max(20),
  }).parse(req.body);
  res.json(await S.placeBet(uid(req), b));
});
sportsRouter.get("/bets", async (req, res) => res.json(await S.myBets(uid(req))));

// ---------- sub-admins and super admin ----------
export const opsSportsRouter = Router();
opsSportsRouter.get("/exposure", async (_req, res) => res.json(await S.exposure()));
opsSportsRouter.get("/pending", async (_req, res) => res.json(await S.awaitingResult()));
opsSportsRouter.post("/events/:id/result", async (req, res) => {
  const b = z.object({ home: z.number().int().min(0).max(50), away: z.number().int().min(0).max(50) }).parse(req.body);
  res.json(await S.setResult(uid(req), req.params.id, b.home, b.away, req.user?.role ?? "sub_admin"));
});
opsSportsRouter.post("/events/:id/void", async (req, res) => res.json(await S.voidEvent(uid(req), req.params.id, req.user?.role ?? "sub_admin")));
opsSportsRouter.post("/events/:id/suspend", async (req, res) =>
  res.json(await S.suspendEvent(uid(req), req.params.id, z.object({ suspended: z.boolean() }).parse(req.body).suspended, req.user?.role ?? "sub_admin")));

// ---------- scheduled jobs (Cloud Scheduler) ----------
export const jobsRouter = Router();
jobsRouter.use((req, res, next) => {
  const want = Buffer.from(process.env.JOB_SECRET ?? "");
  const got = Buffer.from(String(req.headers["x-job-secret"] ?? ""));
  if (!want.length || want.length !== got.length || !timingSafeEqual(want, got)) return res.status(401).json({ error: "No" });
  next();
});
jobsRouter.post("/odds", async (_req, res) => res.json(await S.refreshOdds()));
jobsRouter.post("/settle", async (_req, res) => res.json(await S.settleResults()));
