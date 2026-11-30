import { Router } from "express";
import { randomBytes } from "node:crypto";
import bcrypt from "bcrypt";
import { z } from "zod";
import { User } from "../models/User.js";
import { Guardian } from "../models/Guardian.js";
import { Student } from "../models/Student.js";
import { StudentGuardian } from "../models/StudentGuardian.js";
import { AcademicTerm } from "../models/AcademicTerm.js";
import { ParentPortalAudit, FeeClearance } from "../models/ParentPortal.js";
import { feeClearance } from "../services/feeClearance.js";
import { objectId } from "../validation/academic.js";
import { fail, mutateConfiguration } from "../services/schoolConfiguration.js";
const reason = z.string().trim().min(3).max(500);
const view = (user) =>
  user
    ? {
        id: user.id,
        email: user.email,
        isActive: user.isActive,
        mustChangePassword: user.mustChangePassword,
      }
    : null;
export function parentAccountRoutes() {
  const router = Router();
  router.use(
    [
      "/guardians/:id/portal-account",
      "/guardians/:id/portal-links/:studentId",
      "/students/:id/fee-clearance/:termId",
    ],
    (req, _res, next) => {
      z.object({}).strict().parse(req.query);
      next();
    },
  );
  router.get("/guardians/:id/portal-account", async (req, res) => {
    const schoolId = req.user.schoolId,
      guardianId = objectId.parse(req.params.id);
    if (!(await Guardian.exists({ _id: guardianId, schoolId })))
      fail(404, "Guardian not found.");
    const [account, links, audit] = await Promise.all([
      User.findOne({ schoolId, guardianId, role: "parent" }),
      StudentGuardian.find({ schoolId, guardianId, isActive: true }).populate({
        path: "studentId",
        match: { schoolId },
        select: "firstName lastName admissionNumber status",
      }),
      ParentPortalAudit.find({ schoolId, guardianId })
        .select("action reason createdAt details")
        .sort({ createdAt: -1 })
        .limit(50),
    ]);
    res.json({ account: view(account), links, audit });
  });
  router.post("/guardians/:id/portal-account", async (req, res) => {
    const input = z
      .object({
        action: z.enum(["create", "activate", "deactivate", "reset"]),
        email: z
          .email()
          .max(254)
          .transform((v) => v.toLowerCase())
          .optional(),
        reason,
      })
      .strict()
      .parse(req.body);
    if (input.action === "create" ? !input.email : input.email !== undefined)
      fail(400, "Supply a login email only when creating an account.");
    const schoolId = req.user.schoolId,
      guardianId = objectId.parse(req.params.id);
    const temporaryPassword = ["create", "reset"].includes(input.action)
      ? randomBytes(24).toString("base64url")
      : undefined;
    const passwordHash = temporaryPassword
      ? await bcrypt.hash(temporaryPassword, 12)
      : undefined;
    const account = await mutateConfiguration(schoolId, async (session) => {
      const guardian = await Guardian.findOne({
        _id: guardianId,
        schoolId,
      }).session(session);
      if (!guardian) fail(404, "Guardian not found.");
      if (guardian.status !== "active" && input.action !== "deactivate")
        fail(400, "Only active guardians may access the portal.");
      let user = await User.findOne({ schoolId, guardianId, role: "parent" })
        .select("+sessionVersion")
        .session(session);
      if (input.action === "create") {
        if (user)
          fail(409, "A parent account already exists for this guardian.");
        user = (
          await User.create(
            [
              {
                name: guardian.fullName,
                email: input.email,
                guardianId,
                schoolId,
                role: "parent",
                passwordHash,
                mustChangePassword: true,
              },
            ],
            { session },
          )
        )[0];
      } else {
        if (!user) fail(404, "Parent account not found.");
        user.sessionVersion++;
        if (input.action === "reset") {
          user.passwordHash = passwordHash;
          user.mustChangePassword = true;
        } else user.isActive = input.action === "activate";
        await user.save({ session });
      }
      await ParentPortalAudit.create(
        [
          {
            schoolId,
            guardianId,
            actorId: req.user._id,
            action: "account_" + input.action,
            reason: input.reason,
            details: view(user),
          },
        ],
        { session },
      );
      return view(user);
    });
    res
      .status(input.action === "create" ? 201 : 200)
      .json({ account, ...(temporaryPassword ? { temporaryPassword } : {}) });
  });
  router.put("/guardians/:id/portal-links/:studentId", async (req, res) => {
    const input = z
      .object({ verified: z.boolean(), reason })
      .strict()
      .parse(req.body);
    const schoolId = req.user.schoolId,
      guardianId = objectId.parse(req.params.id),
      studentId = objectId.parse(req.params.studentId);
    await mutateConfiguration(schoolId, async (session) => {
      if (
        !(await Guardian.exists({
          _id: guardianId,
          schoolId,
          ...(input.verified ? { status: "active" } : {}),
        }).session(session)) ||
        !(await Student.exists({
          _id: studentId,
          schoolId,
          ...(input.verified ? { status: "active" } : {}),
        }).session(session))
      )
        fail(404, "Active guardian/student not found.");
      const link = await StudentGuardian.findOneAndUpdate(
        { schoolId, guardianId, studentId, isActive: true },
        { $set: { portalVerified: input.verified, updatedBy: req.user._id } },
        { new: true, session },
      );
      if (!link)
        fail(
          404,
          "Active relationship not found. Link the child after verifying identity.",
        );
      await ParentPortalAudit.create(
        [
          {
            schoolId,
            guardianId,
            studentId,
            actorId: req.user._id,
            action: input.verified ? "link_verified" : "link_revoked",
            reason: input.reason,
          },
        ],
        { session },
      );
    });
    res.json({ verified: input.verified });
  });
  router.get("/students/:id/fee-clearance/:termId", async (req, res) => {
    const schoolId = req.user.schoolId,
      studentId = objectId.parse(req.params.id),
      termId = objectId.parse(req.params.termId);
    const term = await AcademicTerm.findOne({ _id: termId, schoolId });
    if (!term || !(await Student.exists({ _id: studentId, schoolId })))
      fail(404, "Student/term not found.");
    const policy = await FeeClearance.findOne({ schoolId, studentId, termId });
    const audit = await ParentPortalAudit.find({ schoolId, studentId, termId })
      .select("action reason details createdAt")
      .sort({ createdAt: -1 })
      .limit(50);
    res.json({
      policy,
      clearance: await feeClearance(
        schoolId,
        studentId,
        term.sessionId,
        termId,
      ),
      audit,
    });
  });
  router.put("/students/:id/fee-clearance/:termId", async (req, res) => {
    const input = z
      .object({ enabled: z.boolean(), exempt: z.boolean(), reason })
      .strict()
      .parse(req.body);
    const schoolId = req.user.schoolId,
      studentId = objectId.parse(req.params.id),
      termId = objectId.parse(req.params.termId);
    const policy = await mutateConfiguration(schoolId, async (session) => {
      const term = await AcademicTerm.findOne({
        _id: termId,
        schoolId,
      }).session(session);
      if (
        !term ||
        !(await Student.exists({ _id: studentId, schoolId }).session(session))
      )
        fail(404, "Student/term not found.");
      const previous = await FeeClearance.findOne({
        schoolId,
        studentId,
        termId,
      }).session(session);
      const row = await FeeClearance.findOneAndUpdate(
        { schoolId, studentId, termId },
        {
          $set: {
            sessionId: term.sessionId,
            ...input,
            updatedBy: req.user._id,
          },
        },
        { new: true, upsert: true, runValidators: true, session },
      );
      await ParentPortalAudit.create(
        [
          {
            schoolId,
            studentId,
            termId,
            actorId: req.user._id,
            action: "fee_clearance_changed",
            reason: input.reason,
            details: {
              before: previous
                ? { enabled: previous.enabled, exempt: previous.exempt }
                : null,
              after: { enabled: input.enabled, exempt: input.exempt },
            },
          },
        ],
        { session },
      );
      return row;
    });
    res.json({ policy });
  });
  return router;
}
