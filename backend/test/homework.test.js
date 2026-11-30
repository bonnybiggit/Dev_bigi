import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import request from "supertest";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { createApp } from "../src/app.js";
import { initializeDatabase } from "../src/initializeDatabase.js";
import { School } from "../src/models/School.js";
import { User } from "../src/models/User.js";
import { Staff } from "../src/models/Staff.js";
import { Student } from "../src/models/Student.js";
import { Guardian } from "../src/models/Guardian.js";
import { StudentGuardian } from "../src/models/StudentGuardian.js";
import { AcademicSession } from "../src/models/AcademicSession.js";
import { AcademicTerm } from "../src/models/AcademicTerm.js";
import { SchoolClass } from "../src/models/SchoolClass.js";
import { Subject } from "../src/models/Subject.js";
import { TeacherAssignment } from "../src/models/TeacherAssignment.js";
import {
  HomeworkAssignment,
  HomeworkSubmission,
  HomeworkAttachment,
  HomeworkAudit,
} from "../src/models/Homework.js";
const config = {
  NODE_ENV: "test",
  JWT_SECRET: "homework-secret-more-than-32-characters",
  FRONTEND_ORIGIN: "http://localhost:5173",
  BACKUPS_ENABLED: false,
};
let mongo, app, a, b, platform, work, submission, rootFile, studentFile;
const cookie = (user) =>
  `dev_bigi_session=${jwt.sign({ version: user.sessionVersion || 0 }, config.JWT_SECRET, { subject: String(user._id), issuer: "dev-bigi", audience: "dev-bigi-web", expiresIn: "1h" })}`;
const call = (method, url, body, user = a.teacher) => {
  const client = request(app);
  return client[method](url)
    .set("Origin", config.FRONTEND_ORIGIN)
    .set("Cookie", cookie(user))
    .send(body);
};
const teacher = (id) => "/api/teacher/homework" + (id ? "/" + id : "");
const student = (id) => "/api/student/homework" + (id ? "/" + id : "");
const parent = (person = a.student, id = work?._id) =>
  `/api/parent/children/${person.id}/homework${id ? "/" + id : ""}`;
const txt = (
  name = "instructions.txt",
  text = "Private homework instructions",
) => ({
  name,
  contentType: "text/plain",
  data: Buffer.from(text).toString("base64"),
});
const input = (extra = {}) => ({
  sessionId: a.session.id,
  termId: a.term.id,
  classId: a.class.id,
  subjectId: a.subject.id,
  arm: "A",
  title: "Fractions practice",
  instructions: "Solve the problems and explain your working.",
  deadline: new Date(Date.now() + 86400000).toISOString(),
  maxScore: 20,
  allowLate: true,
  reason: "Weekly practice",
  files: [],
  attachmentIds: [],
  ...extra,
});
const query = () => `?sessionId=${a.session.id}&termId=${a.term.id}`;
async function fixture(label) {
  const school = await School.create({
    name: label,
    city: "Lagos",
    country: "Nigeria",
    schoolType: "Primary",
    createdBy: platform._id,
  });
  const admin = await User.create({
    schoolId: school._id,
    role: "school_admin",
    name: "Admin",
    email: `admin-${label}@homework.test`,
    passwordHash: platform.passwordHash,
  });
  const session = await AcademicSession.create({
    schoolId: school._id,
    name: "2026/2027",
    startDate: "2026-09-01",
    endDate: "2027-07-31",
    status: "active",
  });
  const [term, otherTerm] = await AcademicTerm.create([
    {
      schoolId: school._id,
      sessionId: session._id,
      name: "First Term",
      startDate: "2026-09-01",
      endDate: "2026-12-18",
      status: "active",
    },
    {
      schoolId: school._id,
      sessionId: session._id,
      name: "Second Term",
      startDate: "2027-01-05",
      endDate: "2027-04-01",
    },
  ]);
  const schoolClass = await SchoolClass.create({
    schoolId: school._id,
    name: "Primary 1",
    capacity: 30,
    arms: ["A", "B"],
  });
  const subject = await Subject.create({
    schoolId: school._id,
    classId: schoolClass._id,
    name: "Mathematics",
    code: "MTH",
  });
  const base = {
    schoolId: school._id,
    email: `teacher-${label}@homework.test`,
    employeeId: "T1",
    fullName: label + " Teacher",
    phone: "08012345678",
    employmentDate: "2020-01-01",
    department: "Primary",
    designation: "Teacher",
    employmentType: "full_time",
    category: "teaching",
    assignmentMode: "explicit",
    createdBy: admin._id,
    updatedBy: admin._id,
  };
  const staff = await Staff.create(base),
    otherStaff = await Staff.create({
      ...base,
      email: `other-${label}@homework.test`,
      employeeId: "T2",
      fullName: label + " Other Teacher",
    });
  const assignment = await TeacherAssignment.create({
    schoolId: school._id,
    staffId: staff._id,
    sessionId: session._id,
    termId: term._id,
    classId: schoolClass._id,
    arm: "A",
    subjectId: subject._id,
    kind: "teaching",
    createdBy: admin._id,
    updatedBy: admin._id,
  });
  const teacher = await User.create({
    schoolId: school._id,
    staffId: staff._id,
    role: "teacher",
    name: staff.fullName,
    email: staff.email,
    passwordHash: platform.passwordHash,
  });
  const otherTeacher = await User.create({
    schoolId: school._id,
    staffId: otherStaff._id,
    role: "teacher",
    name: otherStaff.fullName,
    email: otherStaff.email,
    passwordHash: platform.passwordHash,
  });
  const studentBase = {
    schoolId: school._id,
    sessionId: session._id,
    classId: schoolClass._id,
    arm: "A",
    firstName: "Ada",
    lastName: label,
    admissionNumber: "ADM1",
    dateOfBirth: "2020-01-01",
    gender: "not_specified",
    address: "Private home",
    admissionDate: "2026-09-01",
    admissionStatus: "admitted",
    createdBy: admin._id,
    updatedBy: admin._id,
  };
  const student = await Student.create(studentBase),
    peer = await Student.create({
      ...studentBase,
      firstName: "Peer",
      admissionNumber: "ADM2",
    }),
    sibling = await Student.create({
      ...studentBase,
      firstName: "Sibling",
      admissionNumber: "ADM3",
      arm: "B",
    });
  const pupil = await User.create({
    schoolId: school._id,
    studentId: student._id,
    role: "student",
    name: student.firstName,
    email: `student-${label}@portal.invalid`,
    passwordHash: platform.passwordHash,
  });
  const peerUser = await User.create({
    schoolId: school._id,
    studentId: peer._id,
    role: "student",
    name: peer.firstName,
    email: `peer-${label}@portal.invalid`,
    passwordHash: platform.passwordHash,
  });
  const guardian = await Guardian.create({
    schoolId: school._id,
    fullName: "Parent",
    primaryPhone: "08012345678",
    address: "Home",
    createdBy: admin._id,
    updatedBy: admin._id,
  });
  await StudentGuardian.create(
    [student, sibling].map((person) => ({
      schoolId: school._id,
      guardianId: guardian._id,
      studentId: person._id,
      relationship: "guardian",
      portalVerified: true,
      createdBy: admin._id,
      updatedBy: admin._id,
    })),
  );
  const parent = await User.create({
    schoolId: school._id,
    guardianId: guardian._id,
    role: "parent",
    name: "Parent",
    email: `parent-${label}@homework.test`,
    passwordHash: platform.passwordHash,
  });
  return {
    school,
    admin,
    session,
    term,
    otherTerm,
    class: schoolClass,
    subject,
    staff,
    otherStaff,
    teacher,
    otherTeacher,
    assignment,
    student,
    peer,
    sibling,
    pupil,
    peerUser,
    guardian,
    parent,
  };
}
before(
  async () => {
    mongo = await MongoMemoryReplSet.create({
      replSet: { count: 1 },
      instanceOpts: [{ launchTimeout: 60000 }],
    });
    await mongoose.connect(mongo.getUri());
    await initializeDatabase();
    platform = await User.create({
      name: "Platform",
      email: "platform@homework.test",
      role: "super_admin",
      passwordHash:
        "$2b$04$TBU4TziJhaeBdQxLEfLISOkhDL8ZnKBYfbt5hEWjJfF7de7VNUcdO",
    });
    a = await fixture("Alpha");
    b = await fixture("Beta");
    app = createApp(config);
  },
  { timeout: 120000 },
);
after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});

test("authorized teachers create private drafts with trusted scope and bounded secure attachments", async () => {
  const result = await call("post", teacher(), input({ files: [txt()] }));
  assert.equal(result.status, 201, JSON.stringify(result.body));
  work = result.body.assignment;
  assert.equal(work.status, "draft");
  assert.equal(work.teacherName, a.staff.fullName);
  const detail = await call("get", teacher(work._id));
  assert.equal(detail.status, 200);
  rootFile = detail.body.files[0];
  assert(!JSON.stringify(detail.body).includes("data:text"));
  assert(!JSON.stringify(detail.body).includes(txt().data));
  assert.equal(
    (await call("get", student(work._id), undefined, a.pupil)).status,
    404,
  );
  assert.equal((await call("get", parent(), undefined, a.parent)).status, 404);
  const file = await call("get", `${teacher(work._id)}/files/${rootFile._id}`);
  assert.equal(file.status, 200);
  assert.match(file.headers["content-disposition"], /^attachment;/);
  assert.equal(file.headers["x-content-type-options"], "nosniff");
  assert.match(file.headers["content-security-policy"], /sandbox/);
  assert.equal(file.text, "Private homework instructions");
});
test("teacher class/subject/arm/term ownership, roles, tenant boundaries and CSRF are enforced", async () => {
  for (const extra of [
    { schoolId: b.school.id },
    { staffId: a.staff.id },
    { teacherName: "Forged" },
    { classId: b.class.id },
    { subjectId: b.subject.id },
    { termId: b.term.id },
    { sessionId: b.session.id },
    { arm: "B" },
    { termId: a.otherTerm.id },
    { maxScore: 0 },
  ])
    assert(
      [400, 403, 404].includes(
        (await call("post", teacher(), input(extra))).status,
      ),
      JSON.stringify(extra),
    );
  assert.equal(
    (await call("get", teacher(work._id), undefined, a.otherTeacher)).status,
    404,
  );
  for (const user of [a.pupil, a.parent, a.admin, platform])
    assert.equal((await call("post", teacher(), input(), user)).status, 403);
  assert.equal(
    (
      await call(
        "put",
        teacher(work._id),
        input({ revision: work.revision }),
        b.teacher,
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await request(app)
        .post(teacher())
        .set("Cookie", cookie(a.teacher))
        .send(input())
    ).status,
    403,
  );
  assert.equal((await request(app).get(teacher(work._id))).status, 401);
  assert.equal(
    (await call("get", teacher() + query() + "&schoolId=" + b.school.id))
      .status,
    400,
  );
  const foreign = await call(
    "get",
    teacher() + `?sessionId=${b.session.id}&termId=${b.term.id}`,
  );
  assert.equal(foreign.status, 404);
});
test("draft editing and publication are revision checked and snapshot only matching active recipients", async () => {
  assert.equal(
    (await call("put", teacher(work._id), input({ revision: 99 }))).status,
    409,
  );
  const edited = await call(
    "put",
    teacher(work._id),
    input({
      revision: work.revision,
      title: "Updated fractions",
      attachmentIds: [rootFile._id],
    }),
  );
  assert.equal(edited.status, 200);
  work = edited.body.assignment;
  assert.equal(
    (
      await call("post", `${teacher(work._id)}/state`, {
        action: "publish",
        revision: 99,
        reason: "Publish now",
      })
    ).status,
    409,
  );
  const result = await call("post", `${teacher(work._id)}/state`, {
    action: "publish",
    revision: work.revision,
    reason: "Approved for class",
  });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  work = result.body.assignment;
  const stored = await HomeworkAssignment.findById(work._id);
  assert.deepEqual(
    stored.cohortIds.map(String).sort(),
    [a.student.id, a.peer.id].sort(),
  );
  assert.equal(
    (await call("get", student(work._id), undefined, a.pupil)).status,
    200,
  );
  assert.equal(
    (await call("get", parent(a.sibling), undefined, a.parent)).status,
    404,
  );
  const lists = await call("get", student() + query(), undefined, a.pupil);
  assert.equal(lists.body.records.length, 1);
  assert.equal(lists.body.records[0].submissionStatus, "not_submitted");
  assert.equal(
    (
      await call(
        "put",
        teacher(work._id),
        input({
          revision: work.revision,
          maxScore: 30,
          attachmentIds: [rootFile._id],
        }),
      )
    ).status,
    409,
  );
});
test("student submissions are owned, atomic, revision checked and isolated from peers and parents", async () => {
  const result = await call(
    "post",
    `${student(work._id)}/submission`,
    {
      revision: 0,
      text: "My original answer",
      files: [txt("answer.txt", "Private Ada answer")],
      attachmentIds: [],
    },
    a.pupil,
  );
  assert.equal(result.status, 200, JSON.stringify(result.body));
  submission = result.body.submission;
  const detail = await call("get", student(work._id), undefined, a.pupil);
  studentFile = detail.body.submission.files[0];
  assert.equal(detail.body.submission.text, "My original answer");
  const peerDetail = await call(
    "get",
    student(work._id),
    undefined,
    a.peerUser,
  );
  assert.equal(peerDetail.body.submission, null);
  assert(!JSON.stringify(peerDetail.body).includes("My original answer"));
  assert.equal(
    (
      await call(
        "get",
        `${student(work._id)}/files/${studentFile._id}`,
        undefined,
        a.peerUser,
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await call(
        "get",
        `${parent()}/files/${studentFile._id}`,
        undefined,
        a.parent,
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await call(
        "post",
        `${parent()}/submission`,
        { revision: submission.revision, text: "Parent forging work" },
        a.parent,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await call(
        "post",
        `${student(work._id)}/submission`,
        {
          revision: submission.revision,
          text: "Foreign child",
          studentId: a.peer.id,
        },
        a.pupil,
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await call(
        "post",
        `${student(work._id)}/submission`,
        { revision: 0, text: "Stale overwrite" },
        a.pupil,
      )
    ).status,
    409,
  );
  assert.equal(
    await HomeworkSubmission.countDocuments({
      homeworkId: work._id,
      studentId: a.student._id,
    }),
    1,
  );
});
test("concurrent submissions cannot create duplicate work or overwrite without the current revision", async () => {
  const responses = await Promise.all([
    call(
      "post",
      `${student(work._id)}/submission`,
      { revision: 0, text: "Peer answer 1" },
      a.peerUser,
    ),
    call(
      "post",
      `${student(work._id)}/submission`,
      { revision: 0, text: "Peer answer 2" },
      a.peerUser,
    ),
  ]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  assert.equal(
    await HomeworkSubmission.countDocuments({
      homeworkId: work._id,
      studentId: a.peer._id,
    }),
    1,
  );
});
test("grading checks permission, revision and score range; feedback is private and returned work can be resubmitted", async () => {
  const url = `${teacher(work._id)}/submissions/${a.student.id}/grade`,
    grade = {
      revision: submission.revision,
      score: 18,
      feedback: "Good reasoning",
      reason: "Reviewed work",
    };
  assert.equal((await call("post", url, { ...grade, score: 21 })).status, 400);
  assert.equal(
    (await call("post", url, { ...grade, revision: 99 })).status,
    409,
  );
  assert.equal((await call("post", url, grade, a.otherTeacher)).status, 404);
  assert.equal((await call("post", url, grade, a.pupil)).status, 403);
  const result = await call("post", url, grade);
  assert.equal(result.status, 200);
  submission = result.body.submission;
  const parentDetail = await call("get", parent(), undefined, a.parent);
  assert.equal(parentDetail.body.submission.score, 18);
  assert.equal(parentDetail.body.submission.feedback, "Good reasoning");
  assert.equal(
    (
      await call(
        "post",
        `${student(work._id)}/submission`,
        { revision: submission.revision, text: "Change graded work" },
        a.pupil,
      )
    ).status,
    409,
  );
  const returned = await call(
    "post",
    `${teacher(work._id)}/submissions/${a.student.id}/return`,
    {
      revision: submission.revision,
      feedback: "Explain question 2",
      reason: "Need correction",
    },
  );
  assert.equal(returned.status, 200);
  submission = returned.body.submission;
  assert.equal(submission.status, "returned");
  assert.equal(submission.score, null);
  const resubmitted = await call(
    "post",
    `${student(work._id)}/submission`,
    {
      revision: submission.revision,
      text: "Corrected answer",
      attachmentIds: [studentFile._id],
    },
    a.pupil,
  );
  assert.equal(resubmitted.status, 200);
  submission = resubmitted.body.submission;
  assert.equal(submission.status, "submitted");
  assert.equal(submission.feedback, "");
  assert(
    await HomeworkAudit.exists({
      homeworkId: work._id,
      submissionId: submission._id,
      action: "graded",
    }),
  );
});
test("deadlines use server time, late work is labelled, and explicit closure blocks further writes", async () => {
  await HomeworkAssignment.updateOne(
    { _id: work._id },
    { $set: { deadline: new Date(Date.now() - 1000), allowLate: false } },
  );
  assert.equal(
    (
      await call(
        "post",
        `${student(work._id)}/submission`,
        { revision: submission.revision, text: "Too late" },
        a.pupil,
      )
    ).status,
    403,
  );
  await HomeworkAssignment.updateOne(
    { _id: work._id },
    { $set: { allowLate: true } },
  );
  const late = await call(
    "post",
    `${student(work._id)}/submission`,
    {
      revision: submission.revision,
      text: "Late answer",
      attachmentIds: [studentFile._id],
    },
    a.pupil,
  );
  assert.equal(late.status, 200);
  submission = late.body.submission;
  assert.equal(submission.late, true);
  const closed = await call("post", `${teacher(work._id)}/state`, {
    action: "close",
    revision: work.revision,
    reason: "Collection completed",
  });
  assert.equal(closed.status, 200);
  work = closed.body.assignment;
  assert.equal(
    (
      await call(
        "post",
        `${student(work._id)}/submission`,
        { revision: submission.revision, text: "Closed" },
        a.pupil,
      )
    ).status,
    409,
  );
  assert.equal((await call("get", parent(), undefined, a.parent)).status, 200);
  assert.equal(
    (
      await call(
        "post",
        `${teacher(work._id)}/submissions/${a.student.id}/return`,
        {
          revision: submission.revision,
          feedback: "Try again",
          reason: "Closed return test",
        },
      )
    ).status,
    409,
  );
  assert.equal(
    (
      await call("post", `${teacher(work._id)}/state`, {
        action: "publish",
        revision: work.revision,
        reason: "Try reopening",
      })
    ).status,
    409,
  );
});
test("secure attachment validation rejects executable formats, traversal, spoofing and oversized bodies atomically", async () => {
  const before = await HomeworkAttachment.countDocuments({
    schoolId: a.school._id,
  });
  for (const file of [
    txt("../escape.txt"),
    txt("script.html"),
    { ...txt("doc.txt"), contentType: "text/html" },
    { ...txt("fake.png"), contentType: "image/png" },
    { ...txt(), data: "%%%=" },
    txt("big.txt", "x".repeat(262145)),
    txt("null.txt", "\0malicious"),
  ]) {
    assert.equal(
      (await call("post", teacher(), input({ files: [file] }))).status,
      400,
      file.name,
    );
  }
  assert.equal(
    await HomeworkAttachment.countDocuments({ schoolId: a.school._id }),
    before,
  );
  assert.equal(
    (
      await call(
        "post",
        teacher(),
        input({
          files: [txt("a.txt"), txt("b.txt"), txt("c.txt"), txt("d.txt")],
        }),
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await call(
        "post",
        teacher(),
        input({ instructions: "x".repeat(1200000) }),
      )
    ).status,
    413,
  );
  assert.equal(
    (
      await call("post", "/api/auth/teacher-login", {
        email: "x".repeat(70000),
        password: "x",
      })
    ).status,
    413,
  );
  assert.equal(
    (await call("post", teacher(), input({ attachmentIds: [rootFile._id] })))
      .status,
    400,
  );
  const original = await HomeworkAttachment.findById(rootFile._id).select(
    "+data",
  );
  await HomeworkAttachment.updateOne(
    { _id: rootFile._id },
    { $set: { data: Buffer.from("tampered") } },
  );
  assert.equal(
    (await call("get", `${teacher(work._id)}/files/${rootFile._id}`)).status,
    409,
  );
  await HomeworkAttachment.updateOne(
    { _id: rootFile._id },
    { $set: { data: original.data } },
  );
});
test("revocation, deactivation, school suspension and guardian verification preserve access boundaries", async () => {
  await TeacherAssignment.updateOne(
    { _id: a.assignment._id },
    { $set: { status: "inactive" } },
  );
  assert.equal((await call("get", teacher(work._id))).status, 404);
  assert.equal((await call("post", teacher(), input())).status, 403);
  assert.equal((await call("get", teacher() + query())).body.records.length, 0);
  assert.equal(
    (await call("get", student(work._id), undefined, a.pupil)).status,
    200,
  );
  await TeacherAssignment.updateOne(
    { _id: a.assignment._id },
    { $set: { status: "active" } },
  );
  await StudentGuardian.updateOne(
    { guardianId: a.guardian._id, studentId: a.student._id },
    { $set: { portalVerified: false } },
  );
  assert.equal((await call("get", parent(), undefined, a.parent)).status, 404);
  await StudentGuardian.updateOne(
    { guardianId: a.guardian._id, studentId: a.student._id },
    { $set: { portalVerified: true } },
  );
  await Staff.updateOne({ _id: a.staff._id }, { $set: { status: "inactive" } });
  assert.equal((await call("get", teacher(work._id))).status, 403);
  await Staff.updateOne({ _id: a.staff._id }, { $set: { status: "active" } });
  await User.updateOne(
    { _id: a.teacher._id },
    { $set: { mustChangePassword: true } },
  );
  assert.equal((await call("get", teacher(work._id))).status, 403);
  await User.updateOne(
    { _id: a.teacher._id },
    { $set: { mustChangePassword: false } },
  );
  await School.updateOne(
    { _id: a.school._id },
    { $set: { status: "suspended" } },
  );
  for (const [url, user] of [
    [teacher(work._id), a.teacher],
    [student(work._id), a.pupil],
    [parent(), a.parent],
  ])
    assert.equal((await call("get", url, undefined, user)).status, 403);
  await School.updateOne({ _id: a.school._id }, { $set: { status: "active" } });
});
test("cohort snapshots do not admit later enrolments and session-wide teaching grants respect the actual term", async () => {
  const moved = await Student.create({
    ...a.student.toObject(),
    _id: new mongoose.Types.ObjectId(),
    admissionNumber: "ADM-LATE",
    firstName: "Later",
  });
  const user = await User.create({
    schoolId: a.school._id,
    role: "student",
    studentId: moved._id,
    name: moved.firstName,
    email: "late@portal.invalid",
    passwordHash: platform.passwordHash,
  });
  assert.equal(
    (await call("get", student(work._id), undefined, user)).status,
    404,
  );
  await TeacherAssignment.updateOne(
    { _id: a.assignment._id },
    { $set: { termId: null } },
  );
  const result = await call(
    "post",
    teacher(),
    input({ termId: a.otherTerm.id, title: "Second-term draft" }),
  );
  assert.equal(result.status, 201, JSON.stringify(result.body));
  await TeacherAssignment.updateOne(
    { _id: a.assignment._id },
    { $set: { termId: a.term._id } },
  );
  assert.equal(
    (await call("get", teacher(result.body.assignment._id))).status,
    404,
  );
});

if (process.env.HOMEWORK_BROWSER === "1")
  test(
    "homework editor, secure files, mobile submission, offline retry, grading and parent monitoring work in a browser",
    { timeout: 90000 },
    async () => {
      const { verifyHomeworkUI } =
        await import("../../scripts/verify-homework-ui.js");
      const result = await verifyHomeworkUI({
        config,
        fixture: a,
        cookies: {
          teacher: cookie(a.teacher),
          student: cookie(a.pupil),
          parent: cookie(a.parent),
        },
        submissionCount: (id) =>
          HomeworkSubmission.countDocuments({
            homeworkId: id,
            studentId: a.student._id,
          }),
      });
      assert.equal(result.checks, 13);
      console.log(`Homework browser evidence: ${result.evidence}`);
    },
  );
