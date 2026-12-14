import { Router } from "express";
import { z } from "zod";
import { authenticate, requirePasswordChanged } from "../middleware/auth.js";
import { NotificationRead } from "../models/NotificationRead.js";
import { notificationFeed, receiptScope } from "../services/notifications.js";
import { fail } from "../services/schoolConfiguration.js";
import { markNotice } from "../services/announcements.js";
import { Student } from "../models/Student.js";
export function notificationRoutes(config) {
  const router = Router();
  router.use(authenticate(config), requirePasswordChanged);
  router.get("/", async (req, res) => {
    if(req.user.role === "school_admin") req.app.locals.ownerMessages?.refreshSoon(req.school);
    const { page } = z
      .object({ page: z.coerce.number().int().min(1).max(100000).default(1) })
      .strict()
      .parse(req.query);
    const rows = await notificationFeed(req);
    res.json({
      records: rows.slice((page - 1) * 30, page * 30),
      total: rows.length,
      unread: rows.filter((r) => !r.read).length,
      asOf: new Date().toISOString(),
      page,
    });
  });
  router.get("/:key", async (req, res) => {
    const key = z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .parse(req.params.key);
    const row = (await notificationFeed(req)).find((row) => row.key === key);
    if (!row) fail(404, "Notification no longer available.");
    res.json({ record: row });
  });
  router.post("/read", async (req, res) => {
    z.object({}).strict().parse(req.query);
    const input = z
      .union([
        z.object({ key: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
        z.object({ before: z.iso.datetime() }).strict(),
      ])
      .parse(req.body);
    const rows = await notificationFeed(req);
    if (input.key && !rows.some((r) => r.key === input.key))
      fail(404, "Notification no longer available.");
    const selected = rows.filter(
      (r) =>
        !r.read &&
        (input.key ? r.key === input.key : r.createdAt <= input.before),
    );
    for (const row of selected.filter((row) => row.kind === "announcement")) {
      const context = row.childId
        ? {
            ...req,
            student: await Student.findOne({
              _id: row.childId,
              schoolId: req.user.schoolId,
              status: "active",
            }),
          }
        : req;
      if (row.childId && !context.student) continue;
      try {
        await markNotice(context, row.noticeId, {
          read: true,
          version: row.revision,
        });
      } catch (error) {
        if (![404, 409].includes(error.status)) throw error;
      }
    }
    if (selected.length)
      await NotificationRead.bulkWrite(
        selected.map((row) => ({
          updateOne: {
            filter: { ...receiptScope(req), key: row.key },
            update: {
              $setOnInsert: {
                ...receiptScope(req),
                key: row.key,
                readAt: new Date(),
              },
            },
            upsert: true,
          },
        })),
      );
    res.status(204).end();
  });
  return router;
}
