import { Router } from "express";
import { z } from "zod";
import { requireRole } from "../auth/rbac.js";
import { assertCustomer, getVipView, setPromoEnabled, vipStats } from "./service.js";

// Customer: GET /me/vip-levels (the same object is also returned as `vip` by GET /me/profile).
export const vipMeRouter = Router();
vipMeRouter.get("/vip-levels", requireRole("customer"), async (req, res) => {
  res.json(await getVipView(req.user!.id));
});

// Super Admin (mounted under /admin/vip and /super-admin/vip behind requireRole("super_admin")).
export const vipAdminRouter = Router();
vipAdminRouter.get("/stats", async (_req, res) => {
  res.json(await vipStats());
});
// Look at one player's VIP state. Looking never pays a bonus.
vipAdminRouter.get("/users/:id", async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  await assertCustomer(id);
  res.json(await getVipView(id, { grant: false }));
});
// Turn the promotion on or off. Off: levels still show progress, but no bonus is paid.
vipAdminRouter.put("/promo", async (req, res) => {
  const body = z.object({ enabled: z.boolean() }).parse(req.body);
  res.json(await setPromoEnabled({ id: req.user!.id, role: req.user!.role }, body.enabled));
});
