import { Router } from "express";
import { z } from "zod";
import bcrypt from "bcrypt";
import mongoose from "mongoose";
import { rateLimit } from "express-rate-limit";
import { authenticate, requirePasswordChanged } from "../middleware/auth.js";
import { Announcement, AnnouncementAudit } from "../models/Announcement.js";
import { User } from "../models/User.js";
import { School } from "../models/School.js";
import { fail } from "../services/schoolConfiguration.js";
import { schoolCodeInput } from "../services/licenseProtocol.js";
import { OwnerConsoleService } from "../services/ownerConsole.js";
const id = z.string().regex(/^[a-f0-9]{24}$/);
export function ownerMessageRoutes(config, service, licenses) {
  const router = Router(),
    directory = new OwnerConsoleService(licenses);
  router.post(
    "/exchange",
    rateLimit({
      windowMs: 60000,
      limit: 120,
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
    async (req, res) => res.json(await service.exchange(req.body)),
  );
  router.use(
    authenticate(config),
    requirePasswordChanged,
    (req, _res, next) => {
      licenses.owner(req.user);
      next();
    },
  );
  router.use(
    rateLimit({
      windowMs: 60000,
      limit: 20,
      keyGenerator: (req) => String(req.user._id),
      skip: (req) => ["GET", "HEAD"].includes(req.method),
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
  );
  router.use((req, _res, next) => {
    if (!["GET", "HEAD"].includes(req.method))
      z.object({}).strict().parse(req.query);
    next();
  });
  router.get("/", async (req, res) => {
    const { schoolCode } = z
      .object({ schoolCode: schoolCodeInput })
      .strict()
      .parse(req.query);
    await directory.school(schoolCode);
    const school = await School.findOne({ schoolCode });
    res.json({
      records: await licenses
        .table("OwnerMessages")
        .find({ schoolCode })
        .sort({ updatedAt: -1 })
        .limit(200)
        .toArray(),
      recipients: school
        ? await User.find({
            schoolId: school._id,
            role: "school_admin",
            isActive: true,
          })
            .select("name role")
            .limit(200)
        : [],
    });
  });
  router.post(
    "/",
    rateLimit({
      windowMs: 60000,
      limit: 10,
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
    async (req, res) => {
      const input = z
        .object({
          schoolCode: schoolCodeInput,
          title: z.string().trim().min(2).max(160),
          body: z.string().trim().min(1).max(10000),
          recipientIds: z
            .array(id)
            .max(200)
            .default([])
            .refine((v) => new Set(v).size === v.length),
          expiresAt: z.iso.datetime().nullable().default(null),
          currentPassword: z.string().min(1).max(72),
        })
        .strict()
        .parse(req.body);
      const actor = await User.findById(req.user._id).select("+passwordHash");
      if (
        !actor ||
        !(await bcrypt.compare(input.currentPassword, actor.passwordHash))
      )
        fail(403, "Current password is incorrect.");
      const transaction = await mongoose.startSession();
      let record;
      try {
        await transaction.withTransaction(
          async () => {
            const school = await directory.school(
              input.schoolCode,
              transaction,
            );
            if (school.status !== "active") fail(403, "School is unavailable.");
            const local = await School.findOne({
              schoolCode: input.schoolCode,
            }).session(transaction);
            if (
              input.recipientIds.length &&
              (!local ||
                (await User.countDocuments({
                  _id: { $in: input.recipientIds },
                  schoolId: local._id,
                  role: "school_admin",
                  isActive: true,
                }).session(transaction)) !== input.recipientIds.length)
            )
              fail(400, "Choose active administrators in this school.");
            if (input.expiresAt && Date.parse(input.expiresAt) <= Date.now())
              fail(400, "Message expiry must be in the future.");
            await licenses
              .table("MessageScope")
              .updateOne(
                { _id: input.schoolCode },
                { $inc: { revision: 1 } },
                { upsert: true, session: transaction },
              );
            if (
              (await licenses
                .table("OwnerMessages")
                .countDocuments(
                  {
                    schoolCode: input.schoolCode,
                    status: "published",
                    $or: [
                      { expiresAt: null },
                      { expiresAt: { $gt: new Date() } },
                    ],
                  },
                  { session: transaction },
                )) >= 200
            )
              fail(
                409,
                "Archive review is required before sending more owner messages.",
              );
            const now = new Date();
            record = {
              _id: new mongoose.Types.ObjectId(),
              schoolCode: input.schoolCode,
              title: input.title,
              body: input.body,
              recipientIds: input.recipientIds.map(
                (id) => new mongoose.Types.ObjectId(id),
              ),
              expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
              createdBy: actor._id,
              authorName: actor.name,
              publishAt: now,
              updatedAt: now,
              revision: 1,
              status: "published",
            };
            await licenses
              .table("OwnerMessages")
              .insertOne(record, { session: transaction });
            if (local) {
              await Announcement.create(
                [
                  {
                    ...record,
                    schoolId: local._id,
                    updatedBy: actor._id,
                    authorRole: "super_admin",
                    privateOwner: true,
                    createdAt: now,
                    scope: "school",
                    recipientRoles: ["school_admin"],
                  },
                ],
                { session: transaction, timestamps: false },
              );
              await AnnouncementAudit.create(
                [
                  {
                    schoolId: local._id,
                    noticeId: record._id,
                    actorId: actor._id,
                    action: "owner_message_sent",
                    reason: "Private owner-to-administrator communication",
                  },
                ],
                { session: transaction },
              );
            }
          },
          { writeConcern: { w: "majority", j: true } },
        );
      } finally {
        await transaction.endSession();
      }
      res.status(201).json({ record });
    },
  );
  router.post("/:id/withdraw", async (req, res) => {
    const input = z
      .object({
        schoolCode: schoolCodeInput,
        currentPassword: z.string().min(1).max(72),
      })
      .strict()
      .parse(req.body);
    const actor = await User.findById(req.user._id).select("+passwordHash");
    if (
      !actor ||
      !(await bcrypt.compare(input.currentPassword, actor.passwordHash))
    )
      fail(403, "Current password is incorrect.");
    const transaction = await mongoose.startSession();
    try {
      await transaction.withTransaction(
        async () => {
          const _id = new mongoose.Types.ObjectId(id.parse(req.params.id));
          const row = await licenses
            .table("OwnerMessages")
            .findOne(
              { _id, schoolCode: input.schoolCode },
              { session: transaction },
            );
          if (!row) fail(404, "Message not found.");
          await licenses
            .table("OwnerMessages")
            .updateOne(
              { _id, schoolCode: input.schoolCode },
              {
                $set: { status: "withdrawn", updatedAt: new Date() },
                $inc: { revision: 1 },
              },
              { session: transaction },
            );
          await Announcement.updateOne(
            { _id, privateOwner: true, ownerReplica: { $ne: true } },
            {
              $set: { status: "withdrawn", updatedBy: actor._id },
              $inc: { revision: 1 },
            },
            { session: transaction },
          );
          await licenses.audit(
            actor,
            "owner_message_withdrawn",
            { schoolCode: input.schoolCode, messageId: String(_id) },
            transaction,
          );
        },
        { writeConcern: { w: "majority", j: true } },
      );
    } finally {
      await transaction.endSession();
    }
    res.status(204).end();
  });
  return router;
}
