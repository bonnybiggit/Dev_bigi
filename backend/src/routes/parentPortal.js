import { Router } from "express";
import { z } from "zod";
import {
  authenticate,
  requireRole,
  requirePasswordChanged,
} from "../middleware/auth.js";
import { StudentGuardian } from "../models/StudentGuardian.js";
import { Student } from "../models/Student.js";
import { studentPortalRoutes } from "./studentPortal.js";
export function parentPortalRoutes(config) {
  const router = Router();
  router.use(
    authenticate(config),
    requireRole("parent"),
    requirePasswordChanged,
  );
  router.get("/children", async (req, res) => {
    z.object({}).strict().parse(req.query);
    const links = await StudentGuardian.find({
      schoolId: req.user.schoolId,
      guardianId: req.guardian._id,
      isActive: true,
      portalVerified: true,
    }).select("studentId");
    const children = await Student.find({
      schoolId: req.user.schoolId,
      _id: { $in: links.map((l) => l.studentId) },
      status: "active",
    })
      .select("firstName middleName lastName admissionNumber classId arm")
      .sort({ firstName: 1, _id: 1 });
    res.json({ children });
  });
  router.use(
    "/children/:studentId",
    studentPortalRoutes(config, { parent: true }),
  );
  return router;
}
