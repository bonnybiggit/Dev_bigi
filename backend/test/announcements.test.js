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
  Announcement,
  AnnouncementRead,
  AnnouncementAudit,
} from "../src/models/Announcement.js";
const config = {
  NODE_ENV: "test",
  JWT_SECRET: "announcement-test-secret-over-32-characters",
  FRONTEND_ORIGIN: "http://localhost:5173",
  BACKUPS_ENABLED: false,
};
let mongo,
  app,
  a,
  b,
  platform,
  schoolNotice,
  classNotice,
  teacherNotice,
  teacherAudienceNotice;
const cookie = (user) =>
  `dev_bigi_session=${jwt.sign({ version: user.sessionVersion || 0 }, config.JWT_SECRET, { subject: String(user._id), issuer: "dev-bigi", audience: "dev-bigi-web", expiresIn: "1h" })}`;
const call = (method, url, body, user = a.admin) => {
  const client = request(app);
  return client[method](url)
    .set("Origin", config.FRONTEND_ORIGIN)
    .set("Cookie", cookie(user))
    .send(body);
};
const base = (user = a.admin, child = a.student) =>
  user.role === "parent"
    ? `/api/parent/children/${child.id}/announcements`
    : `/api/${user.role === "school_admin" ? "school" : user.role}/announcements`;
const input = (extra = {}) => ({
  title: "School information",
  body: "Read this important school information.",
  priority: "normal",
  scope: "school",
  recipientRoles: ["student", "parent", "teacher"],
  sessionId: null,
  termId: null,
  classId: null,
  subjectId: null,
  arm: null,
  publishAt: new Date(Date.now() - 60000).toISOString(),
  expiresAt: null,
  reason: "Approved school communication",
  ...extra,
});
const classInput = (extra = {}) =>
  input({
    scope: "class",
    sessionId: a.session.id,
    termId: a.term.id,
    classId: a.class.id,
    subjectId: a.subject.id,
    arm: "A",
    recipientRoles: ["student", "parent"],
    ...extra,
  });
const create = (data = input(), user = a.admin) =>
  call("post", `${base(user)}/manage`, data, user);
const state = (row, action = "publish", user = a.admin) =>
  call(
    "post",
    `${base(user)}/manage/${row._id}/state`,
    { action, revision: row.revision, reason: "Reviewed communication" },
    user,
  );
const feed = (user = a.pupil, child = a.student) =>
  call("get", base(user, child), undefined, user);
const read = (row, user = a.pupil, child = a.student, value = true) =>
  call(
    "post",
    `${base(user, child)}/${row._id}/read`,
    { read: value, version: row.revision },
    user,
  );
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
    name: label + " Admin",
    email: `admin-${label}@notice.test`,
    passwordHash: platform.passwordHash,
  });
  const session = await AcademicSession.create({
    schoolId: school._id,
    name: "2026/2027",
    startDate: "2026-09-01",
    endDate: "2027-07-31",
    status: "active",
  });
  const term = await AcademicTerm.create({
    schoolId: school._id,
    sessionId: session._id,
    name: "First Term",
    startDate: "2026-09-01",
    endDate: "2026-12-18",
    status: "active",
  });
  const schoolClass = await SchoolClass.create({
    schoolId: school._id,
    name: "Primary 1",
    arms: ["A", "B"],
    capacity: 40,
  });
  const subject = await Subject.create({
    schoolId: school._id,
    classId: schoolClass._id,
    name: "Mathematics",
    code: "MTH",
  });
  const staff = await Staff.create({
    schoolId: school._id,
    employeeId: "T1",
    email: `teacher-${label}@notice.test`,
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
  });
  const otherStaff = await Staff.create({
    ...staff.toObject(),
    _id: new mongoose.Types.ObjectId(),
    employeeId: "T2",
    email: `other-${label}@notice.test`,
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
    sibling = await Student.create({
      ...studentBase,
      firstName: "Bola",
      admissionNumber: "ADM2",
      arm: "B",
    });
  const pupil = await User.create({
    schoolId: school._id,
    studentId: student._id,
    role: "student",
    name: "Ada",
    email: `student-${label}@portal.invalid`,
    passwordHash: platform.passwordHash,
  });
  const guardian = await Guardian.create({
    schoolId: school._id,
    fullName: "Guardian",
    primaryPhone: "08012345678",
    address: "Home",
    createdBy: admin._id,
    updatedBy: admin._id,
  });
  await StudentGuardian.create(
    [student, sibling].map((s) => ({
      schoolId: school._id,
      studentId: s._id,
      guardianId: guardian._id,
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
    name: "Guardian",
    email: `parent-${label}@notice.test`,
    passwordHash: platform.passwordHash,
  });
  return {
    school,
    admin,
    session,
    term,
    class: schoolClass,
    subject,
    staff,
    otherStaff,
    teacher,
    otherTeacher,
    assignment,
    student,
    sibling,
    pupil,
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
      email: "platform@notice.test",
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

test("school administrators create private drafts and body-supplied ownership or recipient escalation is rejected", async () => {
  const result = await create();
  assert.equal(result.status, 201, JSON.stringify(result.body));
  schoolNotice = result.body.notice;
  assert.equal((await feed()).body.total, 0);
  assert.equal(
    (
      await call(
        "get",
        `${base(a.pupil)}/${schoolNotice._id}`,
        undefined,
        a.pupil,
      )
    ).status,
    404,
  );
  for (const extra of [
    { schoolId: b.school.id },
    { createdBy: platform.id },
    { authorRole: "school_admin" },
    { recipientRoles: ["super_admin"] },
    { recipientRoles: [] },
    { recipientRoles: ["student", "student"] },
    { classId: a.class.id },
  ])
    assert.equal((await create(input(extra))).status, 400);
  assert.equal(
    (await call("post", `${base(a.pupil)}/manage`, input(), a.pupil)).status,
    404,
  );
  assert.equal(
    (await call("post", `${base(a.parent)}/manage`, input(), a.parent)).status,
    404,
  );
  assert.equal(
    (await call("post", `${base()}/manage`, input(), platform)).status,
    403,
  );
});
test("school-wide publication respects exact recipient roles and never crosses schools", async () => {
  const result = await state(schoolNotice);
  assert.equal(result.status, 200);
  schoolNotice = result.body.notice;
  for (const user of [a.pupil, a.teacher, a.otherTeacher, a.parent])
    assert(
      (await feed(user)).body.records.some((r) => r._id === schoolNotice._id),
    );
  assert(
    !(await feed(a.admin)).body.records.some((r) => r._id === schoolNotice._id),
  );
  assert.equal((await read(schoolNotice, a.admin)).status, 404);
  assert.equal((await feed(b.pupil, b.student)).body.total, 0);
  assert.equal(
    (
      await call(
        "get",
        `${base(b.admin)}/manage/${schoolNotice._id}`,
        undefined,
        b.admin,
      )
    ).status,
    404,
  );
  assert.equal((await read(schoolNotice, b.pupil, b.student)).status, 404);
});
test("class and role targeting are combined, including exact arms, academic sessions and teacher assignments", async () => {
  let result = await create(classInput({ title: "Class A information" }));
  assert.equal(result.status, 201);
  result = await state(result.body.notice);
  classNotice = result.body.notice;
  assert(
    (await feed(a.pupil)).body.records.some((r) => r._id === classNotice._id),
  );
  assert(
    (await feed(a.parent)).body.records.some((r) => r._id === classNotice._id),
  );
  assert(
    !(await feed(a.parent, a.sibling)).body.records.some(
      (r) => r._id === classNotice._id,
    ),
  );
  assert.equal((await read(classNotice, a.parent, a.sibling)).status, 404);
  assert(
    !(await feed(a.teacher)).body.records.some(
      (r) => r._id === classNotice._id,
    ),
  );
  result = await create(
    classInput({
      title: "Assigned teachers only",
      recipientRoles: ["teacher"],
    }),
  );
  result = await state(result.body.notice);
  teacherAudienceNotice = result.body.notice;
  assert(
    (await feed(a.teacher)).body.records.some(
      (r) => r._id === teacherAudienceNotice._id,
    ),
  );
  assert(
    !(await feed(a.otherTeacher)).body.records.some(
      (r) => r._id === teacherAudienceNotice._id,
    ),
  );
  const bad = await create(classInput({ classId: b.class.id }));
  assert.equal(bad.status, 400);
  assert.equal((await create(classInput({ termId: b.term.id }))).status, 404);
});
test("teacher notices require current exact teaching scope and cannot target staff or the whole school", async () => {
  for (const data of [
    input(),
    classInput({ arm: "B" }),
    classInput({ arm: null }),
    classInput({ recipientRoles: ["teacher"] }),
    classInput({ subjectId: null }),
    classInput({ subjectId: b.subject.id }),
  ])
    assert([400, 403].includes((await create(data, a.teacher)).status));
  const result = await create(
    classInput({ title: "Teacher class reminder" }),
    a.teacher,
  );
  assert.equal(result.status, 201, JSON.stringify(result.body));
  teacherNotice = (await state(result.body.notice, "publish", a.teacher)).body
    .notice;
  assert(
    (await feed(a.pupil)).body.records.some((r) => r._id === teacherNotice._id),
  );
  assert(
    !(await feed(a.parent, a.sibling)).body.records.some(
      (r) => r._id === teacherNotice._id,
    ),
  );
  assert.equal(
    (
      await call(
        "get",
        `${base(a.otherTeacher)}/manage/${teacherNotice._id}`,
        undefined,
        a.otherTeacher,
      )
    ).status,
    404,
  );
  assert.equal(
    (await call("get", `${base(a.admin)}/manage/${teacherNotice._id}`)).status,
    200,
  );
});
test("scheduled and expired publications are excluded from lists, details, read writes and dashboard summaries", async () => {
  const start = new Date(Date.now() + 3600000),
    end = new Date(Date.now() + 7200000);
  let result = await create(
    input({
      title: "Future notice",
      publishAt: start.toISOString(),
      expiresAt: end.toISOString(),
    }),
  );
  assert.equal(result.status, 201);
  result = await state(result.body.notice);
  const scheduled = result.body.notice;
  assert(!(await feed()).body.records.some((r) => r._id === scheduled._id));
  assert.equal((await read(scheduled)).status, 404);
  assert(
    !(
      await call("get", `${base(a.pupil)}/summary`, undefined, a.pupil)
    ).body.latest.some((r) => r._id === scheduled._id),
  );
  await Announcement.updateOne(
    { _id: scheduled._id },
    { $set: { publishAt: new Date(Date.now() - 10000) } },
  );
  assert((await feed()).body.records.some((r) => r._id === scheduled._id));
  await Announcement.updateOne(
    { _id: scheduled._id },
    { $set: { expiresAt: new Date(Date.now() - 1) } },
  );
  assert(!(await feed()).body.records.some((r) => r._id === scheduled._id));
  assert.equal((await read(scheduled)).status, 404);
  assert.equal(
    (await call("get", `${base(a.pupil)}/${scheduled._id}`, undefined, a.pupil))
      .status,
    404,
  );
  assert.equal(
    (
      await create(
        input({ expiresAt: new Date(Date.now() - 120000).toISOString() }),
      )
    ).status,
    400,
  );
});
test("priority ordering, pagination and unread filtering use only eligible notices", async () => {
  for (const priority of ["low", "normal", "high", "urgent"]) {
    const created = await create(
      input({ title: "Priority " + priority, priority }),
    );
    assert.equal(created.status, 201);
    assert.equal((await state(created.body.notice)).status, 200);
  }
  const result = await feed();
  assert.equal(result.body.records[0].priority, "urgent");
  const rank = { urgent: 3, high: 2, normal: 1, low: 0 };
  assert(
    result.body.records.every(
      (r, i, rows) => !i || rank[rows[i - 1].priority] >= rank[r.priority],
    ),
  );
  const page = await call(
    "get",
    `${base(a.pupil)}?page=2&limit=2`,
    undefined,
    a.pupil,
  );
  assert.equal(page.status, 200);
  assert.equal(page.body.records.length, 2);
  assert.equal(
    (
      await call(
        "get",
        `${base(a.pupil)}?schoolId=${b.school.id}`,
        undefined,
        a.pupil,
      )
    ).status,
    400,
  );
});
test("read/unread receipts are per account, version checked and unique under concurrent requests", async () => {
  const before = (
    await call("get", `${base(a.pupil)}/summary`, undefined, a.pupil)
  ).body.unread;
  const results = await Promise.all([read(schoolNotice), read(schoolNotice)]);
  assert(results.every((r) => r.status === 200));
  assert.equal(
    await AnnouncementRead.countDocuments({
      noticeId: schoolNotice._id,
      userId: a.pupil._id,
    }),
    1,
  );
  assert.equal(
    (await call("get", `${base(a.pupil)}/summary`, undefined, a.pupil)).body
      .unread,
    before - 1,
  );
  assert.equal(
    (await feed()).body.records.find((r) => r._id === schoolNotice._id).read,
    true,
  );
  assert.equal(
    (await feed(a.teacher)).body.records.find((r) => r._id === schoolNotice._id)
      .read,
    false,
  );
  assert(
    !(
      await call("get", `${base(a.pupil)}?unread=true`, undefined, a.pupil)
    ).body.records.some((r) => r._id === schoolNotice._id),
  );
  assert.equal(
    (
      await call(
        "post",
        `${base(a.pupil)}/${schoolNotice._id}/read`,
        { read: true, version: 99 },
        a.pupil,
      )
    ).status,
    409,
  );
  assert.equal(
    (
      await call(
        "post",
        `${base(a.pupil)}/${schoolNotice._id}/read`,
        { read: true, version: schoolNotice.revision, userId: a.teacher.id },
        a.pupil,
      )
    ).status,
    400,
  );
  assert.equal(
    (await read(schoolNotice, a.pupil, a.student, false)).status,
    200,
  );
});
test("parent read status is independent for each verified child, including school-wide notices", async () => {
  assert.equal((await read(schoolNotice, a.parent, a.student)).status, 200);
  assert.equal(
    (await feed(a.parent, a.student)).body.records.find(
      (r) => r._id === schoolNotice._id,
    ).read,
    true,
  );
  assert.equal(
    (await feed(a.parent, a.sibling)).body.records.find(
      (r) => r._id === schoolNotice._id,
    ).read,
    false,
  );
  assert.equal(
    (await feed(a.pupil)).body.records.find((r) => r._id === schoolNotice._id)
      .read,
    false,
  );
  assert.equal(
    (await call("get", base(a.parent, b.student), undefined, a.parent)).status,
    404,
  );
  await StudentGuardian.updateOne(
    { guardianId: a.guardian._id, studentId: a.student._id },
    { $set: { portalVerified: false } },
  );
  assert.equal((await read(schoolNotice, a.parent)).status, 404);
  await StudentGuardian.updateOne(
    { guardianId: a.guardian._id, studentId: a.student._id },
    { $set: { portalVerified: true } },
  );
});
test("content edits reset read state without accepting stale editors; withdrawal removes all recipient access", async () => {
  assert.equal(
    (
      await call(
        "put",
        `${base()}/manage/${schoolNotice._id}`,
        input({ revision: 99 }),
      )
    ).status,
    409,
  );
  const edited = await call(
    "put",
    `${base()}/manage/${schoolNotice._id}`,
    input({
      revision: schoolNotice.revision,
      title: "Corrected school information",
    }),
  );
  assert.equal(edited.status, 200);
  const old = schoolNotice;
  schoolNotice = edited.body.notice;
  assert.equal(
    (await feed(a.parent)).body.records.find((r) => r._id === schoolNotice._id)
      .read,
    false,
  );
  assert.equal((await read(old, a.parent)).status, 409);
  const result = await state(schoolNotice, "withdraw");
  assert.equal(result.status, 200);
  schoolNotice = result.body.notice;
  assert(!(await feed()).body.records.some((r) => r._id === schoolNotice._id));
  assert.equal((await read(schoolNotice)).status, 404);
  schoolNotice = (await state(schoolNotice)).body.notice;
  assert((await feed()).body.records.some((r) => r._id === schoolNotice._id));
  assert.equal(
    await AnnouncementAudit.countDocuments({ noticeId: schoolNotice._id }),
    5,
  );
});
test("teacher permission revocation hides teacher notices, blocks management and lets an administrator withdraw them", async () => {
  await TeacherAssignment.updateOne(
    { _id: a.assignment._id },
    { $set: { status: "inactive" } },
  );
  assert(!(await feed()).body.records.some((r) => r._id === teacherNotice._id));
  assert(
    !(await feed(a.teacher)).body.records.some(
      (r) => r._id === teacherAudienceNotice._id,
    ),
  );
  assert.equal(
    (
      await call(
        "get",
        `${base(a.teacher)}/manage/${teacherNotice._id}`,
        undefined,
        a.teacher,
      )
    ).status,
    404,
  );
  assert.equal((await state(teacherNotice, "withdraw", a.admin)).status, 200);
  await TeacherAssignment.updateOne(
    { _id: a.assignment._id },
    { $set: { status: "active" } },
  );
});
test("class transfers and inactive arms immediately change child and teacher recipients", async () => {
  await Student.updateOne({ _id: a.student._id }, { $set: { arm: "B" } });
  assert(!(await feed()).body.records.some((r) => r._id === classNotice._id));
  assert(
    !(await feed(a.parent)).body.records.some((r) => r._id === classNotice._id),
  );
  await Student.updateOne({ _id: a.student._id }, { $set: { arm: "A" } });
  await SchoolClass.updateOne(
    { _id: a.class._id },
    { $set: { inactiveArms: ["A"] } },
  );
  assert(!(await feed()).body.records.some((r) => r._id === classNotice._id));
  assert(
    !(await feed(a.teacher)).body.records.some(
      (r) => r._id === teacherAudienceNotice._id,
    ),
  );
  await SchoolClass.updateOne(
    { _id: a.class._id },
    { $set: { inactiveArms: [] } },
  );
});
test("authentication, password setup, school status and trusted Origin apply to every notice path", async () => {
  assert.equal((await request(app).get(base())).status, 401);
  assert.equal(
    (
      await request(app)
        .post(`${base()}/manage`)
        .set("Cookie", cookie(a.admin))
        .send(input())
    ).status,
    403,
  );
  await User.updateOne(
    { _id: a.teacher._id },
    { $set: { mustChangePassword: true } },
  );
  assert.equal((await feed(a.teacher)).status, 403);
  await User.updateOne(
    { _id: a.teacher._id },
    { $set: { mustChangePassword: false } },
  );
  await School.updateOne(
    { _id: a.school._id },
    { $set: { status: "suspended" } },
  );
  for (const user of [a.admin, a.teacher, a.pupil, a.parent])
    assert.equal((await feed(user)).status, 403);
  await School.updateOne({ _id: a.school._id }, { $set: { status: "active" } });
});

test("administrator selectors intersect roles, classes and individuals without disclosing recipient directories", async () => {
  const created = await create(
    input({
      title: "Selected student only",
      recipientRoles: ["student"],
      targetClassIds: [a.class.id],
      recipientIds: [a.pupil.id],
    }),
  );
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const row = (await state(created.body.notice)).body.notice;
  const own = await feed(a.pupil);
  assert(own.body.records.some((r) => r._id === row._id));
  assert.equal(
    own.body.records.find((r) => r._id === row._id).recipientIds,
    undefined,
  );
  for (const user of [a.parent, a.teacher, b.pupil])
    assert(!(await feed(user)).body.records.some((r) => r._id === row._id));
  const bell = await call("get", "/api/notifications", undefined, a.pupil);
  const event = bell.body.records.find(
    (r) => r.title === "Selected student only",
  );
  assert(event);
  assert.equal(
    (await call("get", "/api/notifications/" + event.key, undefined, a.parent))
      .status,
    404,
  );
  for (const target of [
    { recipientIds: [b.pupil.id] },
    { targetClassIds: [b.class.id] },
    { recipientRoles: ["student"], recipientIds: [a.admin.id] },
  ])
    assert.equal((await create(input(target))).status, 400);
  const allowed = await call("get", base() + "/context");
  assert(allowed.body.recipients.every((u) => !u.email && !u.passwordHash));
  assert(!allowed.body.recipients.some((u) => u._id === b.admin.id));
  assert.equal(
    (await create(classInput({ recipientIds: [a.pupil.id] }), a.teacher))
      .status,
    403,
  );
  const siblingClass = await SchoolClass.create({
    schoolId: a.school._id,
    name: "Primary 2",
    arms: ["A"],
    capacity: 30,
  });
  await Student.updateOne(
    { _id: a.student._id },
    { $set: { classId: siblingClass._id } },
  );
  assert(!(await feed(a.pupil)).body.records.some((r) => r._id === row._id));
  await Student.updateOne(
    { _id: a.student._id },
    { $set: { classId: a.class._id } },
  );
});

if (process.env.ANNOUNCEMENTS_BROWSER === "1")
  test(
    "notice publishing, mobile role feeds, read controls and per-child dashboard counts work in a browser",
    { timeout: 120000 },
    async () => {
      const { verifyAnnouncementsUI } =
        await import("../../scripts/verify-announcements-ui.js");
      const result = await verifyAnnouncementsUI({
        config,
        fixture: a,
        cookies: {
          admin: cookie(a.admin),
          teacher: cookie(a.teacher),
          student: cookie(a.pupil),
          parent: cookie(a.parent),
        },
      });
      assert.equal(result.checks, 16);
      console.log(`Announcements browser evidence: ${result.evidence}`);
    },
  );
