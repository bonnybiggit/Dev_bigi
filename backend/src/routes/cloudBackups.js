import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import bcrypt from "bcrypt";
import { z } from "zod";
import { authenticate, requirePasswordChanged } from "../middleware/auth.js";
import { User } from "../models/User.js";
import { fail } from "../services/schoolConfiguration.js";
import {
  newRecoveryKey,
  recoveryProof,
  recoveryKeyInput,
  schoolCodeInput,
} from "../services/cloudBackupProtocol.js";

export function cloudBackupRoutes(config, service, tenantBackups) {
  const router = Router();
  router.use(
    rateLimit({
      windowMs: 600000,
      limit: 1000,
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
  );
  router.post("/rpc", async (req, res) => {
    service.mode("vault");
    if (req.body?.kind === "machine")
      return res.json(await service.rpc(req.body));
    const p = z
      .object({
        kind: z.literal("recovery"),
        operation: z.enum(["request", "confirm", "chunk"]),
        payload: z.record(z.string(), z.unknown()),
      })
      .strict()
      .parse(req.body);
    res.json(
      await (p.operation === "chunk"
        ? service.recoveryChunk(p.payload)
        : service.recover(p.operation, p.payload)),
    );
  });
  router.use(authenticate(config), requirePasswordChanged);
  router.use(async (req, _res, next) => {
    service.mode("source");
    const p = z
      .object({
        currentPassword: z.string().min(1).max(72),
        payload: z.record(z.string(), z.unknown()).default({}),
      })
      .strict()
      .parse(req.body);
    const user = await User.findById(req.user._id).select("+passwordHash");
    if (!user || !(await bcrypt.compare(p.currentPassword, user.passwordHash)))
      fail(403, "Current password is incorrect.");
    req.cloudPayload = p.payload;
    next();
  });
  router.post("/owner/:operation", async (req, res) => {
    const operation = z
      .enum([
        "status",
        "email.request",
        "email.confirm",
        "key.add",
        "key.revoke",
        "upload",
      ])
      .parse(req.params.operation);
    const peer = await service.owner(req.user);
    let result;
    if (operation === "key.add") {
      z.object({}).strict().parse(req.cloudPayload);
      const recoveryKey = newRecoveryKey();
      result = {
        ...(await service.machine(
          req.user,
          operation,
          recoveryProof(peer.schoolCode, recoveryKey),
        )),
        recoveryKey,
      };
    } else if (operation === "upload") {
      const { recoveryKey, archiveId } = z
        .object({
          recoveryKey: recoveryKeyInput,
          archiveId: z.uuid().optional(),
        })
        .strict()
        .parse(req.cloudPayload);
      result = await service.upload(req.user, recoveryKey, archiveId);
    } else
      result = await service.machine(req.user, operation, req.cloudPayload);
    res.json(result);
  });
  router.post("/replacement/:operation", async (req, res) => {
    if (
      config.DESKTOP_MODE !== true ||
      req.user.role !== "super_admin" ||
      !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
        req.socket.remoteAddress,
      )
    )
      fail(
        403,
        "Cloud recovery requires the local temporary installation owner.",
      );
    await tenantBackups.ready();
    await tenantBackups.emptyReplacement(req.user);
    const operation = z
      .enum(["request", "confirm", "import"])
      .parse(req.params.operation);
    if (operation === "import")
      return res.json({
        backup: await service.importRecovery(req.user, req.cloudPayload),
      });
    const p = z
      .object({
        schoolCode: schoolCodeInput,
        recoveryKey: recoveryKeyInput,
        ...(operation === "confirm"
          ? { challengeId: z.uuid(), code: z.string().regex(/^\d{6}$/) }
          : {}),
      })
      .strict()
      .parse(req.cloudPayload);
    const { recoveryKey, ...payload } = p;
    res.json(
      await service.transport(config.CLOUD_BACKUP_URL, {
        kind: "recovery",
        operation,
        payload: { ...payload, ...recoveryProof(p.schoolCode, recoveryKey) },
      }),
    );
  });
  return router;
}
