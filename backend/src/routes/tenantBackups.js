import { Router } from "express";
import { z } from "zod";
import bcrypt from "bcrypt";
import { rateLimit } from "express-rate-limit";
import { authenticate, requirePasswordChanged } from "../middleware/auth.js";
import { User } from "../models/User.js";
import { fail } from "../services/schoolConfiguration.js";
const objectId = z.string().regex(/^[a-f\d]{24}$/i);
const credentials = z
  .object({
    currentPassword: z.string().min(1).max(72),
    passphrase: z.string().min(16).max(256),
  })
  .strict();
const restoreInput = credentials.extend({
  schoolCode: z.string().regex(/^SCH-[A-F0-9-]{36}$/),
  archiveOwnerPassword: z.string().max(72).optional(),
});
export function tenantBackupRoutes(config, service) {
  const router = Router();
  router.use(authenticate(config), requirePasswordChanged);
  router.use(
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: config.TENANT_BACKUP_RATE_LIMIT ?? 30,
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
  );
  router.use(async (req, _res, next) => {
    z.object({}).strict().parse(req.query);
    await service.ready();
    next();
  });
  const password = async (req, value) => {
    const user = await User.findById(req.user._id).select("+passwordHash");
    if (
      !user ||
      !user.isActive ||
      !(await bcrypt.compare(value, user.passwordHash))
    )
      fail(403, "Current password is incorrect.");
  };
  // Recovery is deliberately local-only, and cannot bootstrap into a populated installation.
  router.use("/replacement", async (req, _res, next) => {
    if (
      config.DESKTOP_MODE !== true ||
      req.user.role !== "super_admin" ||
      !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
        req.socket.remoteAddress,
      )
    )
      fail(
        403,
        "Replacement recovery requires the local temporary installation owner.",
      );
    await service.emptyReplacement(req.user);
    req.replacement = true;
    next();
  });
  const operations = (sub, replacement) => {
    const route = Router({ mergeParams: true });
    route.use(async (req, _res, next) => {
      if (!replacement) {
        req.params.schoolId = objectId.parse(req.params.schoolId);
        await service.owner(req.params.schoolId, req.user);
      }
      next();
    });
    const school = (req) => (replacement ? null : req.params.schoolId);
    if (!replacement) {
      route.get("/schedule", async (req, res) =>
        res.json({
          schedule: await service.scheduler.status(school(req), req.user),
        }),
      );
      route.post("/schedule", async (req, res) => {
        if (
          config.DESKTOP_MODE !== true ||
          !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
            req.socket.remoteAddress,
          )
        )
          fail(403, "Configure schedules on the local Main Server desktop.");
        const input = z
          .object({
            currentPassword: z.string().min(1).max(72),
            enabled: z.boolean(),
            time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
            passphrase: z.string().max(256).optional(),
            cloud: z.boolean().default(false),
          })
          .strict()
          .parse(req.body);
        await password(req, input.currentPassword);
        res.json({
          schedule: await service.scheduler.configure(
            school(req),
            req.user,
            input,
            req.app.locals.cloudBackups,
          ),
        });
      });
    }
    route.get("/", async (req, res) =>
      res.json({
        backups: await service.history(school(req), req.user, replacement),
      }),
    );
    route.post("/", async (req, res) => {
      if (replacement)
        fail(405, "Upload an existing school archive to recover it.");
      const input = credentials.parse(req.body);
      await password(req, input.currentPassword);
      res.status(201).json({
        backup: await service.create(school(req), input.passphrase, req.user),
      });
    });
    route.post("/upload", async (req, res) => {
      if (req.get("content-type") !== "application/octet-stream")
        fail(
          415,
          "Upload the encrypted .schooltenant file as application/octet-stream.",
        );
      res.status(201).json({
        backup: await service.upload(req, school(req), req.user, replacement),
      });
    });
    route.post("/:id/download", async (req, res) => {
      const input = z
        .object({ currentPassword: z.string().min(1).max(72) })
        .strict()
        .parse(req.body);
      await password(req, input.currentPassword);
      const row = await service.job(
        req.params.id,
        school(req),
        req.user,
        replacement,
      );
      const file = await service.checkedFile(row);
      await service.audit(school(req), req.user, "archive_downloaded", {
        archiveId: row._id,
      });
      res.download(file, `${row._id}.schooltenant`);
    });
    route.post("/:id/stage", async (req, res) => {
      const input = restoreInput.parse(req.body);
      await password(req, input.currentPassword);
      res.status(201).json({
        stage: await service.stage(
          req.params.id,
          school(req),
          req.user,
          input,
          replacement,
        ),
      });
    });
    route.post("/:id/inspect", async (req, res) => {
      const input = credentials
        .extend({
          archiveOwnerPassword: z.string().max(72).optional(),
          preview: z.boolean().default(false),
        })
        .parse(req.body);
      await password(req, input.currentPassword);
      const row = await service.job(
        req.params.id,
        school(req),
        req.user,
        replacement,
      );
      const manifest = await service.inspect(
        await service.checkedFile(row),
        input.passphrase,
        { preview: input.preview },
      );
      if (
        replacement
          ? !(await bcrypt.compare(
              input.archiveOwnerPassword || "",
              manifest.ownerPasswordHash,
            ))
          : manifest.schoolId !== school(req) ||
            manifest.ownerId !== String(req.user._id)
      )
        fail(403, "Archive does not belong to this school owner.");
      const stored = { ...manifest };
      delete stored.ownerPasswordHash;
      delete stored.previews;
      await service.jobs.updateOne(
        { _id: row._id },
        {
          $set: {
            manifest: stored,
            ...(row.status === "uploaded" ? { status: "verified" } : {}),
          },
        },
      );
      await service.audit(school(req), req.user, "archive_inspected", {
        archiveId: row._id,
        preview: input.preview,
      });
      res.json({
        manifest: {
          schoolId: manifest.schoolId,
          schoolCode: manifest.schoolCode,
          school: manifest.school,
          createdAt: manifest.createdAt,
          bytes: row.bytes,
          sha256: row.sha256,
          totalRecords: manifest.collections.reduce(
            (sum, c) => sum + c.count,
            0,
          ),
          previews: manifest.previews,
          collections: manifest.collections,
        },
      });
    });
    route.post("/:id/activate", async (req, res) => {
      const input = restoreInput
        .extend({
          confirmation: z.literal("RESTORE SCHOOL"),
          reason: z.string().trim().min(3).max(500),
        })
        .parse(req.body);
      await password(req, input.currentPassword);
      res.json({
        recovery: await service.activate(
          req.params.id,
          school(req),
          req.user,
          input,
          replacement,
        ),
      });
    });
    router.use(sub, route);
  };
  operations("/replacement", true);
  operations("/:schoolId", false);
  return router;
}
