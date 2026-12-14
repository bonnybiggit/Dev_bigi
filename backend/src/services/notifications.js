import { createHash } from "node:crypto";
import { Student } from "../models/Student.js";
import { StudentGuardian } from "../models/StudentGuardian.js";
import { Payment } from "../models/Finance.js";
import { Attendance } from "../models/Attendance.js";
import { Examination } from "../models/Examination.js";
import { ReportCard } from "../models/Result.js";
import { HomeworkAssignment, HomeworkSubmission } from "../models/Homework.js";
import { TimetableEntry } from "../models/Timetable.js";
import { NotificationRead } from "../models/NotificationRead.js";
import { noticeFeed } from "./announcements.js";
import { teacherHomework } from "./homework.js";
import { timetableResources } from "./timetable.js";
import { ownedExam } from "./examinations.js";
import {
  attendancePermitted,
  attendanceAssignmentClauses,
} from "./teacherAccess.js";
import { feeClearance } from "./feeClearance.js";

export const receiptScope = (req) => ({
  schoolId: req.user.schoolId,
  userId: req.user._id,
});
const stamp = (row) =>
  new Date(row.updatedAt || row.createdAt || row.publishAt || 0).toISOString();
const query = (path, row) =>
  path +
  "?" +
  new URLSearchParams(
    Object.fromEntries(
      Object.entries({
        record: String(row._id),
        sessionId: row.sessionId,
        termId: row.termId,
        classId: row.classId,
        arm: row.arm,
        date: row.date?.toISOString().slice(0, 10),
      }).filter(([, v]) => v != null),
    ),
  );
async function permitted(work) {
  try {
    return await work();
  } catch (error) {
    if ([403, 404].includes(error.status)) return null;
    throw error;
  }
}
// Derive events from committed source records. No separate event write can fail
// or get ahead of a transaction. Permissions are re-evaluated on every refresh.
export async function notificationEvents(req) {
  const { role, schoolId } = req.user;
  if (
    !schoolId ||
    !["school_admin", "teacher", "student", "parent"].includes(role)
  )
    return [];
  const events = new Map();
  function add(kind, row, title, path, child = "", read = false) {
    const key = createHash("sha256")
      .update(
        [
          kind,
          row._id,
          stamp(row),
          row.revision || row.publication || "",
          child,
        ].join(":"),
      )
      .digest("hex");
    const fields =
      kind === "announcement"
        ? ["body", "authorName"]
        : kind === "attendance"
          ? ["personName", "date", "status", "className"]
          : kind === "timetable"
            ? [
                "period",
                "day",
                "startMinute",
                "endMinute",
                "status",
                "className",
                "subjectName",
                "staffName",
              ]
            : [];
    const details = Object.fromEntries(
      fields.filter((k) => row[k] != null).map((k) => [k, row[k]]),
    );
    if (["announcement", "attendance", "timetable"].includes(kind))
      path += (path.includes("?") ? "&" : "?") + "notification=" + key;
    events.set(key, {
      key,
      kind,
      title,
      path,
      createdAt: stamp(row),
      read,
      details,
      ...(kind === "announcement"
        ? {
            noticeId: String(row._id),
            childId: child || null,
            revision: row.revision,
          }
        : {}),
    });
  }
  let students = role === "student" ? [req.student] : [];
  if (role === "parent") {
    const links = await StudentGuardian.find({
      schoolId,
      guardianId: req.guardian._id,
      isActive: true,
      portalVerified: true,
    }).select("studentId");
    students = await Student.find({
      schoolId,
      _id: { $in: links.map((l) => l.studentId) },
      status: "active",
    });
  }
  const contexts = ["parent", "student"].includes(role)
    ? students.map((student) => ({ ...req, student }))
    : [req];
  for (const context of contexts) {
    const child = role === "parent" ? String(context.student._id) : "";
    const base =
      role === "parent"
        ? `/parent/children/${child}`
        : role === "school_admin"
          ? "/school"
          : `/${role}`;
    const prefix = child ? `${context.student.firstName}: ` : "";
    for (const row of await noticeFeed(context))
      add(
        "announcement",
        row,
        prefix + (row.privateOwner ? "Private owner message: " : "") + row.title,
        query(base + "/announcements", row),
        child,
        row.read,
      );
    if (["student", "parent"].includes(role)) {
      const studentId = context.student._id;
      if (role === "parent" || req.school.studentFinanceEnabled) {
        for (const row of await Payment.find({
          schoolId,
          studentId,
          status: { $in: ["posted", "reversed"] },
        }))
          add(
            "payment",
            row,
            prefix + `Payment ${row.reference}: ${row.status}`,
            row.status === "posted"
              ? `${base}/fees/receipts/${row._id}`
              : base + "/fees",
            child,
          );
      }
      for (const row of await Attendance.find({
        schoolId,
        kind: "student",
        personId: studentId,
      }))
        add(
          "attendance",
          row,
          prefix +
            `Attendance ${row.date.toISOString().slice(0, 10)}: ${row.status}`,
          query(base + "/attendance", row),
          child,
        );
      for (const row of await ReportCard.find({ schoolId, studentId })) {
        const exam = await Examination.findOne({
          _id: row.examinationId,
          schoolId,
          status: "published",
          publicationNumber: row.publication,
        });
        if (!exam) continue;
        const clearance = await feeClearance(
          schoolId,
          studentId,
          exam.sessionId,
          exam.termId,
        );
        add(
          "result",
          row,
          prefix + "Results published: " + exam.name,
          clearance.allowed
            ? `${base}/report-cards/${row._id}`
            : base + "/report-cards",
          child,
        );
      }
      for (const row of await HomeworkAssignment.find({
        schoolId,
        cohortIds: studentId,
        status: { $in: ["published", "closed"] },
      })) {
        add(
          "homework",
          row,
          prefix + "Homework: " + row.title,
          `${base}/assignments/${row._id}`,
          child,
        );
        const submission = await HomeworkSubmission.findOne({
          schoolId,
          studentId,
          homeworkId: row._id,
        });
        if (submission)
          add(
            "homework",
            submission,
            prefix + `Homework ${submission.status}: ${row.title}`,
            `${base}/assignments/${row._id}`,
            child,
          );
      }
      const filter = {
        schoolId,
        sessionId: context.student.sessionId,
        classId: context.student.classId,
        arm: context.student.arm,
      };

      // Inactive slots retain their identity so cancellations also notify the class.
      for (const row of await TimetableEntry.find(filter))
        if (await timetableResources(row))
          add(
            "timetable",
            row,
            prefix +
              `Timetable ${row.status === "inactive" ? "cancelled" : "updated"}: ${row.period}`,
            query(base + "/timetable", row),
            child,
          );
    } else {
      if (role === "school_admin")
        for (const row of await Payment.find({
          schoolId,
          status: { $in: ["posted", "reversed"] },
        }))
          add(
            "payment",
            row,
            `Payment ${row.reference}: ${row.status}`,
            row.status === "posted"
              ? `/school/finance/receipts/${row._id}`
              : "/school/finance/payments",
          );
      for (const row of await Examination.find({ schoolId }))
        if (await permitted(() => ownedExam(req, row._id)))
          add(
            "result",
            row,
            `Results ${row.status}: ${row.name}`,
            `${base}/examinations/${row._id}`,
          );
      for (const row of await Attendance.find({
        schoolId,
        ...(role === "teacher"
          ? {
              kind: "student",
              $or: attendanceAssignmentClauses(
                req.teacher,
                req.teacherAccess,
              ).concat([{ _id: null }]),
            }
          : {}),
      })) {
        if (
          role === "teacher" &&
          !attendancePermitted(req.teacher, req.teacherAccess, row)
        )
          continue;
        add(
          "attendance",
          row,
          `Attendance ${row.date.toISOString().slice(0, 10)}: ${row.personName}`,
          query(
            role === "teacher"
              ? base + "/attendance"
              : base + "/attendance/" + row.kind,
            row,
          ),
        );
      }
      if (role === "teacher")
        for (const row of await HomeworkAssignment.find({
          schoolId,
          staffId: req.teacher._id,
        })) {
          if (!(await permitted(() => teacherHomework(req, row._id)))) continue;
          add(
            "homework",
            row,
            "Homework: " + row.title,
            `${base}/assignments/${row._id}`,
          );
          for (const submission of await HomeworkSubmission.find({
            schoolId,
            homeworkId: row._id,
          }))
            add(
              "homework",
              submission,
              "Homework " + submission.status + ": " + row.title,
              `${base}/assignments/${row._id}`,
            );
        }
      const timetableScope = { schoolId };
      if (role === "teacher") {
        const groups = [];
        for (const lesson of await TimetableEntry.find({
          schoolId,
          staffId: req.teacher._id,
          kind: "lesson",
          status: "active",
        })) {
          if (await timetableResources(lesson))
            groups.push({
              kind: "break",
              sessionId: lesson.sessionId,
              termId: lesson.termId,
              classId: lesson.classId,
              arm: lesson.arm,
              day: lesson.day,
            });
        }
        timetableScope.$or = [{ staffId: req.teacher._id }, ...groups];
      }
      for (const row of await TimetableEntry.find({
        ...timetableScope,
      }))
        if (role === "school_admin" || (await timetableResources(row)))
          add(
            "timetable",
            row,
            `Timetable ${row.status === "inactive" ? "cancelled" : "updated"}: ${row.period}`,
            query(base + "/timetable", row),
          );
    }
  }
  return [...events.values()].sort(
    (a, b) =>
      b.createdAt.localeCompare(a.createdAt) || a.key.localeCompare(b.key),
  );
}
export async function notificationFeed(req) {
  const events = await notificationEvents(req);
  if (!req.user.schoolId) return [];
  const receipts = new Set(
    (await NotificationRead.find(receiptScope(req)).select("key")).map(
      (r) => r.key,
    ),
  );
  return events.map((row) => ({
    ...row,
    read: row.read || receipts.has(row.key),
  }));
}
