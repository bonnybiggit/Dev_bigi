import { Router } from "express";
import { z } from "zod";
import { rateLimit } from "express-rate-limit";
import { Announcement, AnnouncementAudit } from "../models/Announcement.js";
import { objectId } from "../validation/academic.js";
import { reasonInput } from "../services/homework.js";
import {
  announcementInput,
  noticeContext,
  manageNotice,
  saveNotice,
  stateNotice,
  noticeView,
  noticeFeed,
  recipientNotice,
  markNotice,
} from "../services/announcements.js";
export function announcementRoutes({ manager = false } = {}) {
  const router = Router();
  router.use(
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 300,
      keyGenerator: (req) => String(req.user._id),
      skip: (req) => ["GET", "HEAD"].includes(req.method),
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
  );
  router.use((req, _res, next) => {
    if (req.method !== "GET") z.object({}).strict().parse(req.query);
    next();
  });
  router.get("/summary", async (req, res) => {
    z.object({}).strict().parse(req.query);
    const rows = await noticeFeed(req);
    res.json({
      unread: rows.filter((r) => !r.read).length,
      total: rows.length,
      latest: rows
        .filter((r) => !r.read)
        .slice(0, 5)
        .map(({ body, ...row }) => ({ ...row, preview: body.slice(0, 180) })),
    });
  });
  if (manager) {
    router.get("/context", async (req, res) => {
      z.object({}).strict().parse(req.query);
      res.json(await noticeContext(req));
    });
    router.get("/manage", async (req, res) => {
      const { page, limit } = z
        .object({
          page: z.coerce.number().int().min(1).default(1),
          limit: z.coerce.number().int().min(1).max(50).default(25),
        })
        .strict()
        .parse(req.query);
      const filter = {
        schoolId: req.user.schoolId,
        privateOwner: { $ne: true },
        ...(req.user.role === "teacher" ? { createdBy: req.user._id } : {}),
      };
      const candidates = await Announcement.find(filter).sort({
        updatedAt: -1,
        _id: -1,
      });
      const rows = [];
      for (const row of candidates) {
        try {
          await manageNotice(req, row._id);
          rows.push(noticeView(row, true));
        } catch (error) {
          if (error.status !== 404) throw error;
        }
      }
      res.json({
        records: rows.slice((page - 1) * limit, page * limit),
        total: rows.length,
        page,
        limit,
      });
    });
    router.get("/manage/:id", async (req, res) => {
      z.object({}).strict().parse(req.query);
      const row = await manageNotice(req, objectId.parse(req.params.id));
      res.json({
        notice: noticeView(row, true),
        audit: await AnnouncementAudit.find({
          schoolId: req.user.schoolId,
          noticeId: row._id,
        })
          .select("action reason actorId createdAt")
          .sort({ createdAt: -1 })
          .limit(100),
      });
    });
    router.post("/manage", async (req, res) =>
      res.status(201).json({
        notice: await saveNotice(req, announcementInput.parse(req.body)),
      }),
    );
    router.put("/manage/:id", async (req, res) =>
      res.json({
        notice: await saveNotice(
          req,
          announcementInput
            .extend({ revision: z.number().int().min(1) })
            .parse(req.body),
          objectId.parse(req.params.id),
        ),
      }),
    );
    router.post("/manage/:id/state", async (req, res) =>
      res.json({
        notice: await stateNotice(
          req,
          objectId.parse(req.params.id),
          z
            .object({
              action: z.enum(["publish", "withdraw"]),
              revision: z.number().int().min(1),
              reason: reasonInput,
            })
            .strict()
            .parse(req.body),
        ),
      }),
    );
  }
  router.get("/", async (req, res) => {
    const { page, limit, unread } = z
      .object({
        page: z.coerce.number().int().min(1).default(1),
        limit: z.coerce.number().int().min(1).max(50).default(25),
        unread: z.enum(["true", "false"]).default("false"),
      })
      .strict()
      .parse(req.query);
    let rows = await noticeFeed(req);
    if (unread === "true") rows = rows.filter((r) => !r.read);
    res.json({
      records: rows.slice((page - 1) * limit, page * limit),
      total: rows.length,
      page,
      limit,
    });
  });
  router.get("/:id", async (req, res) => {
    z.object({}).strict().parse(req.query);
    const row = await recipientNotice(req, objectId.parse(req.params.id));
    res.json({ notice: noticeView(row) });
  });
  router.post("/:id/read", async (req, res) =>
    res.json(
      await markNotice(
        req,
        objectId.parse(req.params.id),
        z
          .object({ read: z.boolean(), version: z.number().int().min(1) })
          .strict()
          .parse(req.body),
      ),
    ),
  );
  return router;
}
