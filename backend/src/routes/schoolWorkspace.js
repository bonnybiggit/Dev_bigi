import { Router } from "express";
import { z } from "zod";
import { User } from "../models/User.js";
import { schoolConfigurationRoutes } from "./schoolConfiguration.js";
import { staffRoutes } from "./staff.js";
import { studentRoutes } from "./students.js";
import { guardianRoutes } from "./guardians.js";
import { attendanceRoutes } from "./attendance.js";
import { financeRoutes } from "./finance.js";
import { teacherAccountRoutes } from "./teacherAccounts.js";
import { teacherAssignmentRoutes } from "./teacherAssignments.js";
import { admissionsRoutes } from "./admissions.js";
import { studentAccountRoutes } from "./studentAccounts.js";
import { parentAccountRoutes } from "./parentAccounts.js";
import { timetableRoutes } from "./timetable.js";
import { announcementRoutes } from "./announcements.js";
import { managementReportRoutes } from "./managementReports.js";
import { StudentPortalAudit } from "../models/StudentPortalAudit.js";
import { mutateConfiguration } from "../services/schoolConfiguration.js";
import {
  authenticate,
  requireRole,
  requirePasswordChanged,
  publicUser,
} from "../middleware/auth.js";

export function schoolWorkspaceRoutes(config) {
  const router = Router();
  router.use(
    authenticate(config),
    requireRole("school_admin"),
    requirePasswordChanged,
  );
  router.get("/dashboard", async (req, res) => {
    z.object({}).strict().parse(req.query);
    const filter = { schoolId: req.user.schoolId, role: "school_admin" };
    const [
      totalAdministrators,
      activeAdministrators,
      inactiveAdministrators,
      pendingPasswordChanges,
    ] = await Promise.all([
      User.countDocuments(filter),
      User.countDocuments({ ...filter, isActive: true }),
      User.countDocuments({ ...filter, isActive: false }),
      User.countDocuments({ ...filter, mustChangePassword: true }),
    ]);
    const {
      id,
      name,
      city,
      country,
      schoolType,
      status,
      schoolCode,
      backupOwnerId,
    } = req.school;
    res.json({
      school: {
        id,
        name,
        city,
        country,
        schoolType,
        status,
        schoolCode,
        backupOwnerId,
      },
      stats: {
        totalAdministrators,
        activeAdministrators,
        inactiveAdministrators,
        pendingPasswordChanges,
      },
    });
  });
  router.get("/administrators/:id", async (req, res) => {
    const id = z
      .string()
      .regex(/^[a-f\d]{24}$/i)
      .parse(req.params.id);
    const user = await User.findOne({
      _id: id,
      schoolId: req.user.schoolId,
      role: "school_admin",
    });
    if (!user)
      return res.status(404).json({ message: "Administrator not found." });
    res.json({ administrator: publicUser(user) });
  });
  router.use("/staff", teacherAccountRoutes());
  router.use("/teacher-assignments", teacherAssignmentRoutes());
  router.use(admissionsRoutes());
  router.get("/student-portal-settings", (req, res) =>
    res.json({ enabled: req.school.studentFinanceEnabled === true }),
  );
  router.put("/student-portal-settings", async (req, res) => {
    const { enabled } = z
      .object({ enabled: z.boolean() })
      .strict()
      .parse(req.body);
    await mutateConfiguration(req.user.schoolId, async (session) => {
      req.school.studentFinanceEnabled = enabled;
      await req.school.save({ session });
      await StudentPortalAudit.create(
        [
          {
            schoolId: req.user.schoolId,
            actorId: req.user._id,
            action: "finance_visibility",
            details: { enabled },
          },
        ],
        { session },
      );
    });
    res.json({ enabled });
  });
  router.use("/students", studentAccountRoutes());
  router.use(parentAccountRoutes());
  router.use("/timetable", timetableRoutes({ admin: true }));
  router.use("/announcements", announcementRoutes({ manager: true }));
  router.use("/reports", managementReportRoutes());
  router.use("/staff", staffRoutes());
  router.use("/students", studentRoutes());
  router.use("/guardians", guardianRoutes());
  router.use("/attendance", attendanceRoutes());
  router.use("/finance", financeRoutes());
  router.use(schoolConfigurationRoutes());
  return router;
}
