import { createHash } from "node:crypto";
import { TextDecoder } from "node:util";
import { z } from "zod";
import {
  HomeworkAssignment,
  HomeworkSubmission,
  HomeworkAttachment,
  HomeworkAudit,
} from "../models/Homework.js";
import { Staff } from "../models/Staff.js";
import { User } from "../models/User.js";
import { Student } from "../models/Student.js";
import { AcademicSession } from "../models/AcademicSession.js";
import { AcademicTerm } from "../models/AcademicTerm.js";
import { SchoolClass } from "../models/SchoolClass.js";
import { Subject } from "../models/Subject.js";
import { TeacherAssignment } from "../models/TeacherAssignment.js";
import { objectId } from "../validation/academic.js";
import { decodeLogo } from "./branding.js";
import { fail, mutateConfiguration } from "./schoolConfiguration.js";
const same = (a, b) => String(a) === String(b);
export const reasonInput = z.string().trim().min(3).max(500);
export const filters = z
  .object({ sessionId: objectId, termId: objectId })
  .strict();
const files = z
  .array(
    z
      .object({
        name: z.string().min(1).max(100),
        contentType: z.enum(["image/png", "image/jpeg", "text/plain"]),
        data: z.string().min(4).max(349528),
      })
      .strict(),
  )
  .max(3)
  .default([]);
const fileFields = {
  files,
  attachmentIds: z.array(objectId).max(3).default([]),
};
export const assignmentInput = z
  .object({
    sessionId: objectId,
    termId: objectId,
    classId: objectId,
    subjectId: objectId,
    arm: z.string().trim().max(20).default(""),
    title: z.string().trim().min(2).max(160),
    instructions: z.string().trim().min(1).max(8000),
    deadline: z.iso.datetime({ offset: true }).transform((v) => new Date(v)),
    maxScore: z.number().int().min(1).max(1000),
    allowLate: z.boolean().default(true),
    reason: reasonInput,
    ...fileFields,
  })
  .strict();
export const submissionInput = z
  .object({
    revision: z.number().int().min(0),
    text: z.string().trim().max(12000).default(""),
    ...fileFields,
  })
  .strict();
export const submissionView = (row) =>
  row
    ? {
        _id: row._id,
        studentId: row.studentId,
        text: row.text,
        attachments: row.attachments,
        status: row.status,
        revision: row.revision,
        assignmentRevision: row.assignmentRevision,
        submittedAt: row.submittedAt,
        late: row.late,
        score: row.score,
        feedback: row.feedback,
        gradedAt: row.gradedAt,
      }
    : null;
export const assignmentView = (row) => ({
  _id: row._id,
  sessionId: row.sessionId,
  termId: row.termId,
  classId: row.classId,
  subjectId: row.subjectId,
  arm: row.arm,
  title: row.title,
  instructions: row.instructions,
  deadline: row.deadline,
  maxScore: row.maxScore,
  allowLate: row.allowLate,
  status: row.status,
  revision: row.revision,
  attachments: row.attachments,
  className: row.className,
  subjectName: row.subjectName,
  teacherName: row.teacherName,
  publishedAt: row.publishedAt,
  updatedAt: row.updatedAt,
});
export async function period(schoolId, input, transaction = null) {
  const [session, term] = await Promise.all([
    AcademicSession.findOne({ _id: input.sessionId, schoolId }).session(
      transaction,
    ),
    AcademicTerm.findOne({
      _id: input.termId,
      schoolId,
      sessionId: input.sessionId,
    }).session(transaction),
  ]);
  if (!session || !term) fail(404, "Academic session/term not found.");
  return { session, term };
}
export async function teacherScope(schoolId, staff, scope, transaction = null) {
  const [schoolClass, subject] = await Promise.all([
    SchoolClass.findOne({
      _id: scope.classId,
      schoolId,
      status: "active",
    }).session(transaction),
    Subject.findOne({
      _id: scope.subjectId,
      schoolId,
      classId: scope.classId,
      status: "active",
    }).session(transaction),
  ]);
  if (
    !staff ||
    !schoolClass ||
    !subject ||
    (schoolClass.arms.length
      ? !schoolClass.arms.includes(scope.arm)
      : Boolean(scope.arm)) ||
    schoolClass.inactiveArms.includes(scope.arm)
  )
    return null;
  const allowed =
    staff.assignmentMode === "explicit"
      ? await TeacherAssignment.exists({
          schoolId,
          staffId: staff._id,
          classId: scope.classId,
          subjectId: scope.subjectId,
          arm: scope.arm,
          sessionId: scope.sessionId,
          $or: [{ termId: null }, { termId: scope.termId }],
          kind: "teaching",
          status: "active",
        }).session(transaction)
      : staff.classIds.some((id) => same(id, scope.classId)) &&
        staff.subjectIds.some((id) => same(id, scope.subjectId));
  return allowed
    ? {
        className: schoolClass.name,
        subjectName: subject.name,
        teacherName: staff.fullName,
      }
    : null;
}
async function currentTeacher(req, transaction = null) {
  const user = await User.findOne({
    _id: req.user._id,
    schoolId: req.user.schoolId,
    role: "teacher",
    isActive: true,
    sessionVersion: req.user.sessionVersion,
  }).session(transaction);
  const staff =
    user &&
    (await Staff.findOne({
      _id: user.staffId,
      schoolId: user.schoolId,
      status: "active",
      category: "teaching",
    }).session(transaction));
  if (!staff) fail(403, "Teaching access is unavailable.");
  return staff;
}
export async function teacherHomework(req, id, transaction = null) {
  const staff = await currentTeacher(req, transaction),
    row = await HomeworkAssignment.findOne({
      _id: id,
      schoolId: req.user.schoolId,
      staffId: staff._id,
    }).session(transaction);
  if (!row || !(await teacherScope(req.user.schoolId, staff, row, transaction)))
    fail(404, "Assignment not found or teaching permission has changed.");
  await period(req.user.schoolId, row, transaction);
  return row;
}
export async function studentHomework(req, id, transaction = null) {
  const row = await HomeworkAssignment.findOne({
    _id: id,
    schoolId: req.user.schoolId,
    status: { $in: ["published", "closed"] },
    cohortIds: req.student._id,
  }).session(transaction);
  if (!row) fail(404, "Assignment not found.");
  return row;
}
function decodeFile(file) {
  if (!/^[A-Za-z0-9][A-Za-z0-9 _().-]{0,95}\.(png|jpe?g|txt)$/i.test(file.name))
    fail(400, "Use a simple PNG, JPEG or TXT filename without paths.");
  const data = Buffer.from(file.data, "base64");
  if (
    !data.length ||
    data.length > 262144 ||
    data.toString("base64") !== file.data
  )
    fail(400, "Attachment must contain valid base64 and be at most 256 KiB.");
  const extension = file.name.split(".").at(-1).toLowerCase();
  if (file.contentType === "text/plain") {
    if (extension !== "txt") fail(400, "Attachment extension and type differ.");
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(data);
      if (
        [...text].some(
          (character) =>
            character.codePointAt(0) < 32 &&
            ![9, 10, 13].includes(character.codePointAt(0)),
        )
      )
        throw new Error("control");
    } catch {
      fail(400, "Upload valid UTF-8 plain text.");
    }
  } else {
    if (
      file.contentType === "image/png"
        ? extension !== "png"
        : !["jpg", "jpeg"].includes(extension)
    )
      fail(400, "Attachment extension and type differ.");
    decodeLogo({ contentType: file.contentType, data: file.data });
  }
  return {
    name: file.name,
    contentType: file.contentType,
    data,
    bytes: data.length,
    sha256: createHash("sha256").update(data).digest("hex"),
  };
}
export function validateStoredHomeworkFile(row) {
  const data = Buffer.isBuffer(row.data)
    ? row.data
    : Buffer.from(row.data.value ? row.data.value() : row.data.buffer);
  const decoded = decodeFile({
    name: row.name,
    contentType: row.contentType,
    data: data.toString("base64"),
  });
  if (Number(row.bytes) !== decoded.bytes || row.sha256 !== decoded.sha256)
    fail(400, "Homework attachment integrity failed.");
}
async function attachments(
  req,
  homeworkId,
  submissionId,
  input,
  current,
  transaction,
) {
  if (
    new Set(input.attachmentIds).size !== input.attachmentIds.length ||
    input.attachmentIds.length + input.files.length > 3
  )
    fail(400, "Keep at most three different attachments.");
  if (input.attachmentIds.some((id) => !current.some((v) => same(v, id))))
    fail(400, "An attachment does not belong to this record.");
  const ids = [...input.attachmentIds];
  for (const file of input.files) {
    const decoded = decodeFile(file);
    const saved = (
      await HomeworkAttachment.create(
        [
          {
            schoolId: req.user.schoolId,
            homeworkId,
            ...(submissionId
              ? { submissionId, studentId: req.student._id }
              : {}),
            ...decoded,
            createdBy: req.user._id,
          },
        ],
        { session: transaction },
      )
    )[0];
    ids.push(saved._id);
  }
  return ids;
}
const audit = (
  req,
  row,
  action,
  reason,
  before,
  after,
  transaction,
  submissionId,
) =>
  HomeworkAudit.create(
    [
      {
        schoolId: req.user.schoolId,
        homeworkId: row._id,
        ...(submissionId ? { submissionId } : {}),
        actorId: req.user._id,
        action,
        reason,
        before,
        after,
      },
    ],
    { session: transaction },
  );
export async function saveAssignment(req, input, id = null) {
  return mutateConfiguration(req.user.schoolId, async (transaction) => {
    const staff = await currentTeacher(req, transaction),
      row = id
        ? await teacherHomework(req, id, transaction)
        : new HomeworkAssignment({
            schoolId: req.user.schoolId,
            staffId: staff._id,
            createdBy: req.user._id,
          });
    if (id && row.revision !== input.revision)
      fail(409, "Assignment changed. Reload before editing.");
    await period(req.user.schoolId, input, transaction);
    const names = await teacherScope(
      req.user.schoolId,
      staff,
      input,
      transaction,
    );
    if (!names)
      fail(
        403,
        "You are not assigned to this class, arm, subject and academic period.",
      );
    if (
      id &&
      row.status !== "draft" &&
      (["sessionId", "termId", "classId", "subjectId", "arm"].some(
        (key) => !same(row[key], input[key]),
      ) ||
        row.maxScore !== input.maxScore)
    )
      fail(
        409,
        "Published scope and maximum score are fixed. Create a new assignment instead.",
      );
    const before = id ? assignmentView(row) : null;
    const ids = await attachments(
      req,
      row._id,
      null,
      input,
      row.attachments || [],
      transaction,
    );
    for (const key of [
      "sessionId",
      "termId",
      "classId",
      "subjectId",
      "arm",
      "title",
      "instructions",
      "deadline",
      "maxScore",
      "allowLate",
    ])
      row[key] = input[key];
    Object.assign(row, names, { attachments: ids, updatedBy: req.user._id });
    if (id) row.revision++;
    await row.save({ session: transaction });
    await audit(
      req,
      row,
      id ? "edited" : "created",
      input.reason,
      before,
      assignmentView(row),
      transaction,
    );
    return assignmentView(row);
  });
}
export async function changeState(req, id, input) {
  return mutateConfiguration(req.user.schoolId, async (transaction) => {
    const row = await teacherHomework(req, id, transaction);
    if (row.revision !== input.revision)
      fail(409, "Assignment changed. Reload before changing status.");
    const before = assignmentView(row);
    if (input.action === "publish") {
      if (row.status !== "draft") fail(409, "Only a draft can be published.");
      if (row.deadline <= new Date())
        fail(400, "Choose a future deadline before publishing.");
      const students = await Student.find({
        schoolId: row.schoolId,
        sessionId: row.sessionId,
        classId: row.classId,
        arm: row.arm,
        status: "active",
      })
        .select("_id")
        .session(transaction);
      if (!students.length)
        fail(
          400,
          "There are no active students in this class/arm and session.",
        );
      row.cohortIds = students.map((s) => s._id);
      row.status = "published";
      row.publishedAt = new Date();
    } else {
      if (row.status !== "published")
        fail(409, "Only a published assignment can be closed.");
      row.status = "closed";
    }
    row.revision++;
    row.updatedBy = req.user._id;
    await row.save({ session: transaction });
    await audit(
      req,
      row,
      input.action,
      input.reason,
      before,
      assignmentView(row),
      transaction,
    );
    return assignmentView(row);
  });
}
export async function submitHomework(req, id, input) {
  return mutateConfiguration(req.user.schoolId, async (transaction) => {
    const student = await Student.findOne({
      _id: req.user.studentId,
      schoolId: req.user.schoolId,
      status: "active",
    }).session(transaction);
    const user = await User.exists({
      _id: req.user._id,
      schoolId: req.user.schoolId,
      role: "student",
      studentId: req.user.studentId,
      isActive: true,
      sessionVersion: req.user.sessionVersion,
    }).session(transaction);
    if (!student || !user) fail(403, "Student access is unavailable.");
    const row = await studentHomework(req, id, transaction),
      now = new Date();
    if (row.status !== "published")
      fail(409, "This assignment is closed for submissions.");
    if (!row.allowLate && now > row.deadline)
      fail(403, "The submission deadline has passed.");
    let submission = await HomeworkSubmission.findOne({
      schoolId: row.schoolId,
      homeworkId: row._id,
      studentId: student._id,
    }).session(transaction);
    if ((submission?.revision || 0) !== input.revision)
      fail(409, "Submission changed. Reload before submitting.");
    if (submission?.status === "graded")
      fail(
        409,
        "A graded submission must be returned by the teacher before resubmission.",
      );
    const before = submissionView(submission);
    submission ||= new HomeworkSubmission({
      schoolId: row.schoolId,
      homeworkId: row._id,
      studentId: student._id,
      revision: 0,
    });
    const ids = await attachments(
      req,
      row._id,
      submission._id,
      input,
      submission.attachments || [],
      transaction,
    );
    if (!input.text && !ids.length)
      fail(400, "Provide submission text or an attachment.");
    Object.assign(submission, {
      text: input.text,
      attachments: ids,
      status: "submitted",
      revision: submission.revision + 1,
      assignmentRevision: row.revision,
      submittedAt: now,
      late: now > row.deadline,
      score: null,
      feedback: "",
      gradedBy: null,
      gradedAt: null,
    });
    await submission.save({ session: transaction });
    await audit(
      req,
      row,
      "submitted",
      "Student submitted work",
      before,
      submissionView(submission),
      transaction,
      submission._id,
    );
    return submissionView(submission);
  });
}
export async function gradeHomework(
  req,
  id,
  studentId,
  input,
  returned = false,
) {
  return mutateConfiguration(req.user.schoolId, async (transaction) => {
    const row = await teacherHomework(req, id, transaction),
      submission = await HomeworkSubmission.findOne({
        schoolId: row.schoolId,
        homeworkId: row._id,
        studentId,
      }).session(transaction);
    if (!submission) fail(404, "Submission not found.");
    if (returned && row.status !== "published")
      fail(409, "Closed assignments cannot be returned for resubmission.");
    if (submission.revision !== input.revision)
      fail(409, "Submission changed. Reload before grading.");
    if (!returned && input.score > row.maxScore)
      fail(400, "Score exceeds this assignment's maximum.");
    const before = submissionView(submission);
    Object.assign(submission, {
      status: returned ? "returned" : "graded",
      score: returned ? null : input.score,
      feedback: input.feedback,
      gradedAt: new Date(),
      gradedBy: req.user._id,
      revision: submission.revision + 1,
    });
    await submission.save({ session: transaction });
    await audit(
      req,
      row,
      returned ? "returned" : "graded",
      input.reason,
      before,
      submissionView(submission),
      transaction,
      submission._id,
    );
    return submissionView(submission);
  });
}
export async function fileMetadata(ids, schoolId) {
  return HomeworkAttachment.find({ schoolId, _id: { $in: ids } }).select(
    "name contentType bytes sha256",
  );
}
