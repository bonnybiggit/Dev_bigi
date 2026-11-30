import { Router } from "express";
import { z } from "zod";
import { rateLimit } from "express-rate-limit";
import { createHash } from "node:crypto";
import {
  HomeworkAssignment,
  HomeworkSubmission,
  HomeworkAttachment,
  HomeworkAudit,
} from "../models/Homework.js";
import { AcademicSession } from "../models/AcademicSession.js";
import { AcademicTerm } from "../models/AcademicTerm.js";
import { SchoolClass } from "../models/SchoolClass.js";
import { Subject } from "../models/Subject.js";
import { Student } from "../models/Student.js";
import { TeacherAssignment } from "../models/TeacherAssignment.js";
import { objectId } from "../validation/academic.js";
import { fail } from "../services/schoolConfiguration.js";
import {
  assignmentInput,
  submissionInput,
  reasonInput,
  filters,
  period,
  teacherScope,
  teacherHomework,
  studentHomework,
  assignmentView,
  submissionView,
  saveAssignment,
  changeState,
  submitHomework,
  gradeHomework,
  fileMetadata,
} from "../services/homework.js";
const same = (a, b) => String(a) === String(b);
async function choices(req) {
  const schoolId = req.user.schoolId;
  const [sessions, terms, classes, subjects, assignments] = await Promise.all([
    AcademicSession.find({ schoolId }).select("name status"),
    AcademicTerm.find({ schoolId }).select("name sessionId status"),
    SchoolClass.find({ schoolId, status: "active" }).select(
      "name arms inactiveArms",
    ),
    Subject.find({ schoolId, status: "active" }).select("name classId"),
    TeacherAssignment.find({
      schoolId,
      staffId: req.teacher._id,
      kind: "teaching",
      status: "active",
    }),
  ]);
  const options = [];
  for (const term of terms)
    for (const schoolClass of classes)
      for (const subject of subjects.filter((s) =>
        same(s.classId, schoolClass._id),
      ))
        for (const arm of schoolClass.arms.length ? schoolClass.arms : [""]) {
          if (schoolClass.inactiveArms.includes(arm)) continue;
          const allowed =
            req.teacher.assignmentMode === "explicit"
              ? assignments.some(
                  (a) =>
                    same(a.sessionId, term.sessionId) &&
                    (!a.termId || same(a.termId, term._id)) &&
                    same(a.classId, schoolClass._id) &&
                    same(a.subjectId, subject._id) &&
                    a.arm === arm,
                )
              : req.teacher.classIds.some((id) => same(id, schoolClass._id)) &&
                req.teacher.subjectIds.some((id) => same(id, subject._id));
          if (allowed)
            options.push({
              sessionId: term.sessionId,
              termId: term._id,
              classId: schoolClass._id,
              subjectId: subject._id,
              arm,
              className: schoolClass.name,
              subjectName: subject.name,
            });
        }
  const selectedTerms = terms.filter((t) =>
    options.some((o) => same(o.termId, t._id)),
  );
  return {
    sessions: sessions.filter((s) =>
      selectedTerms.some((t) => same(t.sessionId, s._id)),
    ),
    terms: selectedTerms,
    choices: options,
  };
}
export function homeworkRoutes({ teacher = false, parent = false } = {}) {
  const router = Router();
  router.use(
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 60,
      keyGenerator: (req) => String(req.user._id),
      skip: (req) => ["GET", "HEAD"].includes(req.method),
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
  );
  router.use((req, _res, next) => {
    if (parent && !["GET", "HEAD"].includes(req.method))
      fail(403, "Parents may monitor homework but cannot submit or grade it.");
    if (req.method !== "GET") z.object({}).strict().parse(req.query);
    next();
  });
  router.get("/context", async (req, res) => {
    z.object({}).strict().parse(req.query);
    if (teacher) return res.json(await choices(req));
    const schoolId = req.user.schoolId;
    const rows = await HomeworkAssignment.find({
      schoolId,
      cohortIds: req.student._id,
      status: { $in: ["published", "closed"] },
    }).select("sessionId");
    const ids = [req.student.sessionId, ...rows.map((r) => r.sessionId)];
    const [sessions, terms] = await Promise.all([
      AcademicSession.find({ schoolId, _id: { $in: ids } }).select(
        "name status",
      ),
      AcademicTerm.find({ schoolId, sessionId: { $in: ids } }).select(
        "name sessionId status",
      ),
    ]);
    res.json({ sessions, terms, choices: [] });
  });
  router.get("/", async (req, res) => {
    const input = filters.parse(req.query);
    await period(req.user.schoolId, input);
    const rows = await HomeworkAssignment.find({
      schoolId: req.user.schoolId,
      ...input,
      ...(teacher
        ? { staffId: req.teacher._id }
        : {
            cohortIds: req.student._id,
            status: { $in: ["published", "closed"] },
          }),
    }).sort({ deadline: -1, _id: -1 });
    const records = [];
    for (const row of rows) {
      if (teacher && !(await teacherScope(req.user.schoolId, req.teacher, row)))
        continue;
      const submissions = await HomeworkSubmission.find({
        schoolId: req.user.schoolId,
        homeworkId: row._id,
        ...(!teacher ? { studentId: req.student._id } : {}),
      });
      const { instructions, attachments, ...summary } = assignmentView(row);
      records.push({
        ...summary,
        instructions: instructions.slice(0, 240),
        attachmentCount: attachments.length,
        ...(teacher
          ? {
              recipients: row.cohortIds.length,
              submitted: submissions.length,
              graded: submissions.filter((s) => s.status === "graded").length,
            }
          : {
              submission: submissionView(submissions[0]),
              submissionStatus: submissions[0]?.status || "not_submitted",
            }),
      });
    }
    res.json({ records });
  });
  const getHomework = (req, id) =>
    teacher ? teacherHomework(req, id) : studentHomework(req, id);
  router.get("/:id", async (req, res) => {
    z.object({}).strict().parse(req.query);
    const row = await getHomework(req, objectId.parse(req.params.id));
    const ownSubmissions = await HomeworkSubmission.find({
      schoolId: req.user.schoolId,
      homeworkId: row._id,
      ...(!teacher ? { studentId: req.student._id } : {}),
    });
    const submissions = [];
    for (const submission of ownSubmissions)
      submissions.push({
        ...submissionView(submission),
        files: await fileMetadata(submission.attachments, req.user.schoolId),
      });
    const students = teacher
      ? await Student.find({
          schoolId: req.user.schoolId,
          _id: { $in: row.cohortIds },
        }).select("firstName middleName lastName admissionNumber status")
      : undefined;
    res.json({
      assignment: assignmentView(row),
      files: await fileMetadata(row.attachments, req.user.schoolId),
      ...(teacher
        ? {
            students,
            submissions,
            audit: await HomeworkAudit.find({
              schoolId: req.user.schoolId,
              homeworkId: row._id,
            })
              .select("action reason createdAt actorId")
              .sort({ createdAt: -1 })
              .limit(100),
          }
        : { submission: submissions[0] || null }),
    });
  });
  router.get("/:id/files/:fileId", async (req, res) => {
    z.object({}).strict().parse(req.query);
    const row = await getHomework(req, objectId.parse(req.params.id)),
      fileId = objectId.parse(req.params.fileId);
    const file = await HomeworkAttachment.findOne({
      _id: fileId,
      schoolId: req.user.schoolId,
      homeworkId: row._id,
    }).select("+data");
    if (!file) fail(404, "Attachment not found.");
    let allowed =
      !file.submissionId && row.attachments.some((id) => same(id, file._id));
    if (file.submissionId) {
      const submission = await HomeworkSubmission.findOne({
        _id: file.submissionId,
        schoolId: req.user.schoolId,
        homeworkId: row._id,
        ...(!teacher ? { studentId: req.student._id } : {}),
      });
      allowed = Boolean(
        submission && submission.attachments.some((id) => same(id, file._id)),
      );
    }
    if (!allowed) fail(404, "Attachment not found.");
    if (
      file.bytes !== file.data.length ||
      createHash("sha256").update(file.data).digest("hex") !== file.sha256
    )
      fail(409, "Attachment integrity verification failed.");
    res
      .set({
        "Content-Type": file.contentType,
        "Content-Disposition": `attachment; filename="${file.name.replace(/[^A-Za-z0-9 _().-]/g, "_")}"`,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox; default-src 'none'",
      })
      .send(file.data);
  });
  if (teacher) {
    router.post("/", async (req, res) =>
      res.status(201).json({
        assignment: await saveAssignment(req, assignmentInput.parse(req.body)),
      }),
    );
    router.put("/:id", async (req, res) =>
      res.json({
        assignment: await saveAssignment(
          req,
          assignmentInput
            .extend({ revision: z.number().int().min(1) })
            .parse(req.body),
          objectId.parse(req.params.id),
        ),
      }),
    );
    router.post("/:id/state", async (req, res) =>
      res.json({
        assignment: await changeState(
          req,
          objectId.parse(req.params.id),
          z
            .object({
              action: z.enum(["publish", "close"]),
              revision: z.number().int().min(1),
              reason: reasonInput,
            })
            .strict()
            .parse(req.body),
        ),
      }),
    );
    for (const action of ["grade", "return"]) {
      router.post(`/:id/submissions/:studentId/${action}`, async (req, res) => {
        const shape = {
          revision: z.number().int().min(1),
          feedback: z.string().trim().max(4000),
          reason: reasonInput,
        };
        const input = (
          action === "grade"
            ? z.object({ ...shape, score: z.number().int().min(0).max(1000) })
            : z.object({ ...shape, feedback: shape.feedback.min(1) })
        )
          .strict()
          .parse(req.body);
        res.json({
          submission: await gradeHomework(
            req,
            objectId.parse(req.params.id),
            objectId.parse(req.params.studentId),
            input,
            action === "return",
          ),
        });
      });
    }
  } else if (!parent)
    router.post("/:id/submission", async (req, res) =>
      res.json({
        submission: await submitHomework(
          req,
          objectId.parse(req.params.id),
          submissionInput.parse(req.body),
        ),
      }),
    );
  return router;
}
