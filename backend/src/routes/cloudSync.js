import { Router } from "express";
import { z } from "zod";
import bcrypt from "bcrypt";
import { rateLimit } from "express-rate-limit";
import {
  authenticate,
  requirePasswordChanged,
  requireRole,
  requireRoles,
} from "../middleware/auth.js";
import { User } from "../models/User.js";
import { fail } from "../services/schoolConfiguration.js";
import { MAX_AGE } from "../services/cloudProtocol.js";
export function cloudSyncRoutes(config, service) {
  const router = Router();
  router.get("/info", (_req, res) =>
    res.json({
      mode: config.CLOUD_SYNC_MODE || "off",
      readOnly: config.CLOUD_SYNC_MODE === "receiver",
      maxAgeSeconds: MAX_AGE / 1000,
    }),
  );
  router.post(
    "/receive",
    rateLimit({
      windowMs: 60000,
      limit: 120,
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
    async (req, res) => res.json(await service.receive(req.body)),
  );
  router.get(
    "/replica",
    authenticate(config, { allowStaleReplica: true }),
    requireRoles("parent", "student"),
    requirePasswordChanged,
    async (req, res) => {
      if (config.CLOUD_SYNC_MODE !== "receiver")
        fail(404, "Remote receiver is disabled.");
      z.object({}).strict().parse(req.query);
      res.json(await service.replicaStatus(req.user.schoolId));
    },
  );
  router.use(
    authenticate(config),
    requireRole("school_admin"),
    requirePasswordChanged,
  );
  router.use(async (req, _res, next) => {
    z.object({}).strict().parse(req.query);
    await service.owner(req.user);
    next();
  });
  router.get("/status", async (req, res) =>
    res.json(await service.status(req.user.schoolId)),
  );
  router.use(
    rateLimit({
      windowMs: 60000,
      limit: 10,
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
  );
  router.post("/settings", async (req, res) => {
    const input = z
      .object({
        enabled: z.boolean(),
        currentPassword: z.string().min(1).max(72),
      })
      .strict()
      .parse(req.body);
    const user = await User.findById(req.user._id).select("+passwordHash");
    if (
      !user ||
      !(await bcrypt.compare(input.currentPassword, user.passwordHash))
    )
      fail(403, "Current password is incorrect.");
    res.json(await service.setEnabled(req.user, input.enabled));
  });
  router.post("/push", async (req, res) => {
    z.object({}).strict().parse(req.body);
    res.json(await service.push(req.user.schoolId, true));
  });
  return router;
}
