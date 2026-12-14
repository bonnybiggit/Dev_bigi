import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import bcrypt from "bcrypt";
import { z } from "zod";
import { authenticate, requirePasswordChanged } from "../middleware/auth.js";
import { User } from "../models/User.js";
import { fail } from "../services/schoolConfiguration.js";
import { schoolCodeInput } from "../services/licenseProtocol.js";
import { OwnerConsoleService } from "../services/ownerConsole.js";
export function licenseRoutes(config, service) {
  const router = Router();
  const owner = new OwnerConsoleService(service);
  router.post(
    "/activation/exchange",
    rateLimit({
      windowMs: 600000,
      limit: 20,
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
    async (req, res) => res.json(await owner.exchange(req.body)),
  );
  router.use(authenticate(config));
  router.get("/status", async (req, res) => {
    if (config.CLOUD_SYNC_MODE === "receiver") {
      const row = await req.app.locals.cloudSync.replicaStatus(
        req.user.schoolId,
      );
      const meta = await req.app.locals.cloudSync.db
        .collection("_cloudSyncReplica")
        .findOne({ _id: String(req.user.schoolId) });
      const license = meta?.license;
      return res.json({
        state: license?.state || "unavailable",
        readOnly: true,
        reminder: license?.reminder || null,
        license: license?.expiresAt ? { expiresAt: license.expiresAt } : null,
        onlineActivation: false,
        syncedAt: row.syncedAt,
      });
    }
    const onlineActivation = Boolean(
      config.LICENSE_ACTIVATION_URL || config.LICENSE_MODE === "issuer",
    );
    res.json(
      req.school
        ? { ...(await service.status(req.school.schoolCode)), onlineActivation }
        : {
            state: service.enabled ? "platform" : "unmanaged",
            readOnly: false,
            installationId: config.LICENSE_INSTALLATION_ID,
            onlineActivation,
            canIssue:
              config.DESKTOP_MODE !== true &&
              config.LICENSE_MODE === "issuer" &&
              req.user.role === "super_admin" &&
              String(req.user._id) === config.LICENSE_OWNER_ID,
          },
    );
  });
  router.use(requirePasswordChanged);
  router.use(
    rateLimit({
      windowMs: 600000,
      limit: 60,
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
  );
  async function password(req, value) {
    z.string().min(1).max(72).parse(value);
    const account = await User.findById(req.user._id).select("+passwordHash");
    if (!account || !(await bcrypt.compare(value, account.passwordHash)))
      fail(403, "Current password is incorrect.");
  }
  router.post("/activate", async (req, res) => {
    const input = z
      .object({
        activationCode: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
        currentPassword: z.string().min(1).max(72),
      })
      .strict()
      .parse(req.body);
    if (
      req.user.role !== "school_admin" ||
      String(req.school.backupOwnerId) !== String(req.user._id)
    )
      fail(403, "Only the designated school owner may activate its license.");
    await password(req, input.currentPassword);
    res.json(await owner.activate(req.school, req.user, input.activationCode));
  });
  router.post("/import", async (req, res) => {
    const input = z
      .object({
        token: z.string().max(12000),
        schoolCode: schoolCodeInput,
        currentPassword: z.string().min(1).max(72),
      })
      .strict()
      .parse(req.body);
    if (req.user.role === "school_admin") {
      if (
        String(req.school.backupOwnerId) !== String(req.user._id) ||
        req.school.schoolCode !== input.schoolCode
      )
        fail(
          403,
          "Only this school's designated owner may import its license.",
        );
    } else if (
      req.user.role !== "super_admin" ||
      config.DESKTOP_MODE !== true ||
      !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
        req.socket.remoteAddress,
      )
    )
      fail(
        403,
        "Replacement license import requires the local installation owner.",
      );
    await password(req, input.currentPassword);
    res.json(await service.install(input.token, input.schoolCode, req.user));
  });
  router.use((req, _res, next) => {
    service.owner(req.user);
    next();
  });
  router.get("/owner/schools", async (req, res) =>
    res.json(await owner.schools(req.query, req.user)),
  );
  router.post("/owner/schools", async (req, res) => {
    const p = z
      .object({
        currentPassword: z.string().min(1).max(72),
        school: z.record(z.string(), z.unknown()),
      })
      .strict()
      .parse(req.body);
    await password(req, p.currentPassword);
    res
      .status(201)
      .json({ school: await owner.registerExternal(p.school, req.user) });
  });
  router.get("/owner/payments/:schoolCode", async (req, res) =>
    res.json({
      payments: await owner.payments(req.params.schoolCode, req.user),
    }),
  );
  router.get("/owner/report", async (req, res) =>
    res.json(await owner.report(req.query, req.user)),
  );
  router.get("/owner/license/:id", async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const row = await service.table("Issued").findOne({ _id: id });
    if (!row) fail(404, "License not found.");
    res.json({ token: row.token, payload: row.payload });
  });
  router.post("/owner/payments", async (req, res) => {
    const p = z
      .object({
        currentPassword: z.string().min(1).max(72),
        payment: z.record(z.string(), z.unknown()),
      })
      .strict()
      .parse(req.body);
    await password(req, p.currentPassword);
    res
      .status(201)
      .json({ payment: await owner.confirmPayment(p.payment, req.user) });
  });
  router.post("/owner/issue", async (req, res) => {
    const p = z
      .object({
        currentPassword: z.string().min(1).max(72),
        request: z.record(z.string(), z.unknown()),
      })
      .strict()
      .parse(req.body);
    await password(req, p.currentPassword);
    res.status(201).json(await owner.issue(p.request, req.user));
  });
  router.post("/owner/activation-code", async (req, res) => {
    const p = z
      .object({
        currentPassword: z.string().min(1).max(72),
        licenseId: z.uuid(),
      })
      .strict()
      .parse(req.body);
    await password(req, p.currentPassword);
    res.json(await owner.activationCode(p.licenseId, req.user));
  });
  router.get("/packages", async (_req, res) =>
    res.json({ packages: await service.packages() }),
  );
  router.put("/packages", async (req, res) => {
    const p = z
      .object({
        currentPassword: z.string().min(1).max(72),
        package: z.record(z.string(), z.unknown()),
      })
      .strict()
      .parse(req.body);
    await password(req, p.currentPassword);
    res.json({ package: await service.savePackage(p.package, req.user) });
  });
  router.get("/issued", async (_req, res) =>
    res.json({
      licenses: await service
        .table("Issued")
        .find({}, { projection: { token: 1, payload: 1, reason: 1 } })
        .sort({ "payload.issuedAt": -1 })
        .limit(200)
        .toArray(),
    }),
  );
  router.post("/issue", async (req, res) => {
    const p = z
      .object({
        currentPassword: z.string().min(1).max(72),
        license: z.record(z.string(), z.unknown()),
      })
      .strict()
      .parse(req.body);
    await password(req, p.currentPassword);
    res.status(201).json(await service.issue(p.license, req.user));
  });
  return router;
}
