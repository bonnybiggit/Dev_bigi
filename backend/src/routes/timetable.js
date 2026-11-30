import { Router } from "express";
import { z } from "zod";
import { AcademicSession } from "../models/AcademicSession.js";
import { AcademicTerm } from "../models/AcademicTerm.js";
import { SchoolClass } from "../models/SchoolClass.js";
import { Subject } from "../models/Subject.js";
import { Staff } from "../models/Staff.js";
import { TimetableEntry, TimetableAudit } from "../models/Timetable.js";
import { objectId } from "../validation/academic.js";
import { fail } from "../services/schoolConfiguration.js";
import {
  timetableInput,
  timetableFilters,
  reasonInput,
  timetablePeriod,
  timetableView,
  saveTimetable,
  cancelTimetable,
  visibleTimetable,
} from "../services/timetable.js";
const schoolView = (school) => ({
  name: school.name,
  logoUrl: school.logoUrl,
  address: school.address,
  city: school.city,
  country: school.country,
});
export function timetableRoutes({ admin = false, teacher = false } = {}) {
  const router = Router();
  router.get("/context", async (req, res) => {
    z.object({}).strict().parse(req.query);
    const schoolId = req.user.schoolId;
    const [sessions, terms, classes, subjects, staff] = await Promise.all([
      AcademicSession.find({
        schoolId,
        ...(!admin && !teacher ? { _id: req.student.sessionId } : {}),
      }).select("name status"),
      AcademicTerm.find({
        schoolId,
        ...(!admin && !teacher ? { sessionId: req.student.sessionId } : {}),
      }).select("name sessionId status"),
      admin
        ? SchoolClass.find({ schoolId }).select("name arms inactiveArms status")
        : !teacher
          ? SchoolClass.find({ schoolId, _id: req.student.classId }).select(
              "name arms status",
            )
          : [],
      admin ? Subject.find({ schoolId }).select("name classId status") : [],
      admin
        ? Staff.find({ schoolId, category: "teaching" }).select(
            "fullName status",
          )
        : [],
    ]);
    res.json({
      school: schoolView(req.school),
      sessions,
      terms,
      classes,
      subjects,
      staff,
      ...(teacher ? { teacherName: req.teacher.fullName } : {}),
      ...(!admin && !teacher
        ? {
            studentName: [
              req.student.firstName,
              req.student.middleName,
              req.student.lastName,
            ]
              .filter(Boolean)
              .join(" "),
            classId: req.student.classId,
            arm: req.student.arm,
          }
        : {}),
    });
  });
  router.get("/", async (req, res) => {
    const input = (
      admin
        ? timetableFilters.extend({
            classId: objectId.optional(),
            arm: z.string().max(20).optional(),
            staffId: objectId.optional(),
            status: z.enum(["active", "inactive", "all"]).default("active"),
          })
        : timetableFilters
    ).parse(req.query);
    const schoolId = req.user.schoolId;
    if (!admin && !teacher && String(req.student.sessionId) !== input.sessionId)
      fail(404, "Academic period not found for this student.");
    const { session, term } = await timetablePeriod(schoolId, input);
    let records;
    const scope = { schoolId, sessionId: session._id, termId: term._id };
    if (admin) {
      if (
        input.classId &&
        !(await SchoolClass.exists({ _id: input.classId, schoolId }))
      )
        fail(404, "Class not found.");
      if (
        input.staffId &&
        !(await Staff.exists({
          _id: input.staffId,
          schoolId,
          category: "teaching",
        }))
      )
        fail(404, "Teacher not found.");
      records = (
        await TimetableEntry.find({
          ...scope,
          ...(input.classId ? { classId: input.classId } : {}),
          ...(input.arm !== undefined ? { arm: input.arm } : {}),
          ...(input.staffId ? { staffId: input.staffId } : {}),
          ...(input.status !== "all" ? { status: input.status } : {}),
        }).sort({ day: 1, startMinute: 1, _id: 1 })
      ).map(timetableView);
    } else
      records = await visibleTimetable(
        {
          ...scope,
          ...(!teacher
            ? { classId: req.student.classId, arm: req.student.arm }
            : {}),
        },
        { staffId: teacher ? req.teacher._id : null },
      );
    res.json({
      records,
      school: schoolView(req.school),
      session: { _id: session._id, name: session.name },
      term: { _id: term._id, name: term.name },
    });
  });
  if (admin) {
    router.post("/", async (req, res) => {
      z.object({}).strict().parse(req.query);
      res
        .status(201)
        .json({
          record: await saveTimetable(
            req.user.schoolId,
            req.user._id,
            timetableInput.parse(req.body),
          ),
        });
    });
    router.put("/:id", async (req, res) => {
      z.object({}).strict().parse(req.query);
      res.json({
        record: await saveTimetable(
          req.user.schoolId,
          req.user._id,
          timetableInput
            .extend({ revision: z.number().int().min(1) })
            .parse(req.body),
          objectId.parse(req.params.id),
        ),
      });
    });
    router.delete("/:id", async (req, res) => {
      z.object({}).strict().parse(req.query);
      const input = z
        .object({ revision: z.number().int().min(1), reason: reasonInput })
        .strict()
        .parse(req.body);
      res.json({
        record: await cancelTimetable(
          req.user.schoolId,
          req.user._id,
          objectId.parse(req.params.id),
          input,
        ),
      });
    });
    router.get("/:id/audit", async (req, res) => {
      z.object({}).strict().parse(req.query);
      const id = objectId.parse(req.params.id),
        schoolId = req.user.schoolId;
      if (!(await TimetableEntry.exists({ _id: id, schoolId })))
        fail(404, "Timetable entry not found.");
      res.json({
        records: await TimetableAudit.find({ schoolId, timetableId: id })
          .select("action reason actorId before after createdAt")
          .sort({ createdAt: -1 })
          .limit(100),
      });
    });
  }
  return router;
}
