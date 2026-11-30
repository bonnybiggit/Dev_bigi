import { z } from "zod";
import {
  Announcement,
  AnnouncementRead,
  AnnouncementAudit,
} from "../models/Announcement.js";
import { Staff } from "../models/Staff.js";
import { User } from "../models/User.js";
import { AcademicSession } from "../models/AcademicSession.js";
import { AcademicTerm } from "../models/AcademicTerm.js";
import { SchoolClass } from "../models/SchoolClass.js";
import { Subject } from "../models/Subject.js";
import { TeacherAssignment } from "../models/TeacherAssignment.js";
import { teacherScope, period, reasonInput } from "./homework.js";
import { objectId } from "../validation/academic.js";
import { fail, mutateConfiguration } from "./schoolConfiguration.js";
const same = (a, b) => String(a) === String(b);
export const roles = ["school_admin", "teacher", "student", "parent"];
export const announcementInput = z
  .object({
    title: z.string().trim().min(2).max(160),
    body: z.string().trim().min(1).max(10000),
    priority: z.enum(["low", "normal", "high", "urgent"]),
    scope: z.enum(["school", "class"]),
    recipientRoles: z
      .array(z.enum(roles))
      .min(1)
      .max(4)
      .refine((v) => new Set(v).size === v.length),
    sessionId: objectId.nullable().default(null),
    termId: objectId.nullable().default(null),
    classId: objectId.nullable().default(null),
    subjectId: objectId.nullable().default(null),
    arm: z.string().trim().max(20).nullable().default(null),
    publishAt: z.iso.datetime({ offset: true }).transform((v) => new Date(v)),
    expiresAt: z.iso
      .datetime({ offset: true })
      .transform((v) => new Date(v))
      .nullable()
      .default(null),
    reason: reasonInput,
  })
  .strict();
export const noticeView = (row) => ({
  _id: row._id,
  title: row.title,
  body: row.body,
  priority: row.priority,
  scope: row.scope,
  recipientRoles: row.recipientRoles,
  sessionId: row.sessionId,
  termId: row.termId,
  classId: row.classId,
  subjectId: row.subjectId,
  arm: row.arm,
  publishAt: row.publishAt,
  expiresAt: row.expiresAt,
  status: row.status,
  revision: row.revision,
  authorName: row.authorName,
  authorRole: row.authorRole,
  updatedAt: row.updatedAt,
  className: row.className,
  subjectName: row.subjectName,
  sessionName: row.sessionName,
  termName: row.termName,
});
async function authorStaff(row, transaction = null) {
  return Staff.findOne({
    _id: row.staffId,
    schoolId: row.schoolId,
    category: "teaching",
    status: "active",
  }).session(transaction);
}
export async function manageNotice(req, id, transaction = null) {
  const row = await Announcement.findOne({
    _id: id,
    schoolId: req.user.schoolId,
    ...(req.user.role === "teacher" ? { createdBy: req.user._id } : {}),
  }).session(transaction);
  if (!row) fail(404, "Notice not found.");
  if (
    req.user.role === "teacher" &&
    !(await teacherScope(
      row.schoolId,
      await authorStaff(row, transaction),
      row,
      transaction,
    ))
  )
    fail(404, "Notice not found or teaching permission has changed.");
  return row;
}
async function validateTarget(req, row, input, transaction) {
  if (input.expiresAt && input.expiresAt <= input.publishAt)
    fail(400, "Expiry must follow the publishing date.");
  if (input.scope === "school") {
    if (row.authorRole === "teacher")
      fail(403, "Teachers cannot publish school-wide notices.");
    if (
      [
        input.sessionId,
        input.termId,
        input.classId,
        input.subjectId,
        input.arm,
      ].some((v) => v !== null)
    )
      fail(400, "School-wide notices must not carry class or academic scope.");
    return { className: "", subjectName: "", sessionName: "", termName: "" };
  }
  if (!input.sessionId || !input.termId || !input.classId)
    fail(400, "Class notices require a session, term and class.");
  const { session, term } = await period(req.user.schoolId, input, transaction);
  const schoolClass = await SchoolClass.findOne({
    _id: input.classId,
    schoolId: req.user.schoolId,
    status: "active",
  }).session(transaction);
  if (
    !schoolClass ||
    (input.arm !== null &&
      (schoolClass.arms.length
        ? !schoolClass.arms.includes(input.arm)
        : Boolean(input.arm))) ||
    schoolClass.inactiveArms.includes(input.arm)
  )
    fail(400, "Choose an active class and arm.");
  const subject = input.subjectId
    ? await Subject.findOne({
        _id: input.subjectId,
        schoolId: req.user.schoolId,
        classId: input.classId,
        status: "active",
      }).session(transaction)
    : null;
  if (input.subjectId && !subject)
    fail(400, "Choose a subject belonging to this class.");
  if (row.authorRole === "teacher") {
    if (
      input.arm === null ||
      !input.subjectId ||
      input.recipientRoles.some((r) => !["student", "parent"].includes(r))
    )
      fail(
        403,
        "Teacher notices require an exact teaching scope and may target only students and parents.",
      );
    if (
      !(await teacherScope(
        req.user.schoolId,
        await authorStaff(row, transaction),
        input,
        transaction,
      ))
    )
      fail(403, "Teaching permission does not cover this notice's target.");
  }
  return {
    className: schoolClass.name,
    subjectName: subject?.name || "",
    sessionName: session.name,
    termName: term.name,
  };
}
export async function saveNotice(req, input, id = null) {
  return mutateConfiguration(req.user.schoolId, async (transaction) => {
    const user = await User.findOne({
      _id: req.user._id,
      schoolId: req.user.schoolId,
      role: req.user.role,
      isActive: true,
      sessionVersion: req.user.sessionVersion,
    }).session(transaction);
    if (!user) fail(403, "Publishing access is unavailable.");
    const row = id
      ? await manageNotice(req, id, transaction)
      : new Announcement({
          schoolId: user.schoolId,
          createdBy: user._id,
          authorRole: user.role,
          staffId: user.role === "teacher" ? user.staffId : null,
          authorName: user.name,
        });
    if (id && row.revision !== input.revision)
      fail(409, "Notice changed. Reload before editing.");
    const names = await validateTarget(req, row, input, transaction);
    const before = id ? noticeView(row) : null;
    for (const key of [
      "title",
      "body",
      "priority",
      "scope",
      "recipientRoles",
      "sessionId",
      "termId",
      "classId",
      "subjectId",
      "arm",
      "publishAt",
      "expiresAt",
    ])
      row[key] = input[key];
    Object.assign(row, names);
    row.updatedBy = user._id;
    if (id) row.revision++;
    await row.save({ session: transaction });
    await AnnouncementAudit.create(
      [
        {
          schoolId: user.schoolId,
          noticeId: row._id,
          actorId: user._id,
          action: id ? "edited" : "created",
          reason: input.reason,
          before,
          after: noticeView(row),
        },
      ],
      { session: transaction },
    );
    return noticeView(row);
  });
}
export async function stateNotice(req, id, input) {
  return mutateConfiguration(req.user.schoolId, async (transaction) => {
    const row = await manageNotice(req, id, transaction);
    if (row.revision !== input.revision)
      fail(409, "Notice changed. Reload before publishing.");
    if (input.action === "publish") {
      if (row.status === "published")
        fail(409, "This notice is already published.");
      if (row.expiresAt && row.expiresAt <= new Date())
        fail(400, "An expired notice cannot be published.");
      await validateTarget(req, row, row, transaction);
    }
    const before = noticeView(row);
    row.status = input.action === "publish" ? "published" : "withdrawn";
    row.updatedBy = req.user._id;
    row.revision++;
    await row.save({ session: transaction });
    await AnnouncementAudit.create(
      [
        {
          schoolId: req.user.schoolId,
          noticeId: row._id,
          actorId: req.user._id,
          action: input.action,
          reason: input.reason,
          before,
          after: noticeView(row),
        },
      ],
      { session: transaction },
    );
    return noticeView(row);
  });
}
export async function eligible(req, row, transaction = null) {
  if (!row.recipientRoles.includes(req.user.role)) return false;
  if (
    row.authorRole === "teacher" &&
    !(await teacherScope(
      row.schoolId,
      await authorStaff(row, transaction),
      row,
      transaction,
    ))
  )
    return false;
  if (row.scope === "school") return true;
  const [session, term, schoolClass] = await Promise.all([
    AcademicSession.exists({
      _id: row.sessionId,
      schoolId: row.schoolId,
    }).session(transaction),
    AcademicTerm.exists({
      _id: row.termId,
      schoolId: row.schoolId,
      sessionId: row.sessionId,
    }).session(transaction),
    SchoolClass.findOne({
      _id: row.classId,
      schoolId: row.schoolId,
      status: "active",
    }).session(transaction),
  ]);
  if (!session || !term || !schoolClass) return false;
  if (
    row.arm !== null &&
    (schoolClass.inactiveArms.includes(row.arm) ||
      (schoolClass.arms.length
        ? !schoolClass.arms.includes(row.arm)
        : Boolean(row.arm)))
  )
    return false;
  if (req.student)
    return (
      same(row.sessionId, req.student.sessionId) &&
      same(row.classId, req.student.classId) &&
      (row.arm === null || row.arm === req.student.arm) &&
      !schoolClass.inactiveArms.includes(req.student.arm)
    );
  if (req.user.role === "school_admin") return true;
  if (req.user.role !== "teacher") return false;
  const staff = await Staff.findOne({
    _id: req.user.staffId,
    schoolId: row.schoolId,
    status: "active",
    category: "teaching",
  }).session(transaction);
  if (!staff) return false;
  if (staff.assignmentMode !== "explicit")
    return (
      staff.classIds.some((id) => same(id, row.classId)) &&
      (!row.subjectId || staff.subjectIds.some((id) => same(id, row.subjectId)))
    );
  return Boolean(
    await TeacherAssignment.exists({
      schoolId: row.schoolId,
      staffId: staff._id,
      classId: row.classId,
      sessionId: row.sessionId,
      $or: [{ termId: null }, { termId: row.termId }],
      ...(row.arm !== null
        ? { arm: row.arm }
        : { arm: { $nin: schoolClass.inactiveArms } }),
      ...(row.subjectId ? { subjectId: row.subjectId, kind: "teaching" } : {}),
      status: "active",
    }).session(transaction),
  );
}
export async function recipientNotice(req, id, transaction = null) {
  const now = new Date(),
    row = await Announcement.findOne({
      _id: id,
      schoolId: req.user.schoolId,
      status: "published",
      publishAt: { $lte: now },
      $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
    }).session(transaction);
  if (!row || !(await eligible(req, row, transaction)))
    fail(404, "Notice not found.");
  return row;
}
const receiptScope = (req) => ({
  schoolId: req.user.schoolId,
  userId: req.user._id,
  childId: req.user.role === "parent" ? req.student._id : null,
});
export async function noticeFeed(req) {
  const now = new Date(),
    rows = await Announcement.find({
      schoolId: req.user.schoolId,
      status: "published",
      recipientRoles: req.user.role,
      publishAt: { $lte: now },
      $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
    }).sort({ publishAt: -1, _id: -1 });
  const receipts = await AnnouncementRead.find(receiptScope(req));
  const receiptMap = new Map(receipts.map((r) => [String(r.noticeId), r]));
  const result = [];
  for (const row of rows) {
    if (!(await eligible(req, row))) continue;
    const receipt = receiptMap.get(String(row._id));
    result.push({
      ...noticeView(row),
      read: Boolean(receipt?.read && receipt.version === row.revision),
    });
  }
  const rank = { urgent: 3, high: 2, normal: 1, low: 0 };
  return result.sort(
    (a, b) =>
      rank[b.priority] - rank[a.priority] ||
      new Date(b.publishAt) - new Date(a.publishAt) ||
      String(b._id).localeCompare(String(a._id)),
  );
}
export async function markNotice(req, id, input) {
  return mutateConfiguration(req.user.schoolId, async (transaction) => {
    const row = await recipientNotice(req, id, transaction);
    if (row.revision !== input.version)
      fail(
        409,
        "Notice changed. Open the current version before marking it read.",
      );
    await AnnouncementRead.findOneAndUpdate(
      { ...receiptScope(req), noticeId: row._id },
      {
        $set: {
          version: row.revision,
          read: input.read,
          readAt: input.read ? new Date() : null,
        },
      },
      { upsert: true, new: true, runValidators: true, session: transaction },
    );
    return { read: input.read, version: row.revision };
  });
}
export async function noticeContext(req) {
  const schoolId = req.user.schoolId;
  const [sessions, terms, classes, subjects, assignments] = await Promise.all([
    AcademicSession.find({ schoolId }).select("name status"),
    AcademicTerm.find({ schoolId }).select("name sessionId status"),
    SchoolClass.find({ schoolId, status: "active" }).select(
      "name arms inactiveArms",
    ),
    Subject.find({ schoolId, status: "active" }).select("name classId"),
    req.user.role === "teacher"
      ? TeacherAssignment.find({
          schoolId,
          staffId: req.user.staffId,
          kind: "teaching",
          status: "active",
        })
      : [],
  ]);
  const choices = [];
  if (req.user.role === "teacher")
    for (const term of terms)
      for (const c of classes)
        for (const subject of subjects.filter((s) => same(s.classId, c._id)))
          for (const arm of c.arms.length ? c.arms : [""]) {
            if (c.inactiveArms.includes(arm)) continue;
            const ok =
              req.teacher.assignmentMode === "explicit"
                ? assignments.some(
                    (a) =>
                      same(a.sessionId, term.sessionId) &&
                      (!a.termId || same(a.termId, term._id)) &&
                      same(a.classId, c._id) &&
                      same(a.subjectId, subject._id) &&
                      a.arm === arm,
                  )
                : req.teacher.classIds.some((id) => same(id, c._id)) &&
                  req.teacher.subjectIds.some((id) => same(id, subject._id));
            if (ok)
              choices.push({
                sessionId: term.sessionId,
                termId: term._id,
                classId: c._id,
                subjectId: subject._id,
                arm,
                className: c.name,
                subjectName: subject.name,
                sessionName: sessions.find((s) => same(s._id, term.sessionId))
                  ?.name,
                termName: term.name,
              });
          }
  if (req.user.role === "teacher")
    return { choices, roles: ["student", "parent"] };
  return { sessions, terms, classes, subjects, choices, roles };
}
