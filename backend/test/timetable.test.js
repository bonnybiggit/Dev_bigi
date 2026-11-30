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
import { TimetableEntry, TimetableAudit } from "../src/models/Timetable.js";
const config = {
  NODE_ENV: "test",
  JWT_SECRET: "timetable-test-secret-at-least-32-characters",
  FRONTEND_ORIGIN: "http://localhost:5173",
  BACKUPS_ENABLED: false,
};
let mongo, app, a, b, platform, entry, breakEntry;
const cookie = (user) =>
  `dev_bigi_session=${jwt.sign({ version: user.sessionVersion || 0 }, config.JWT_SECRET, { subject: String(user._id), issuer: "dev-bigi", audience: "dev-bigi-web", expiresIn: "1h" })}`;
const call = (method, url, body, user = a.admin) => {
  const client = request(app);
  return client[method](url)
    .set("Origin", config.FRONTEND_ORIGIN)
    .set("Cookie", cookie(user))
    .send(body);
};
const input = (extra = {}) => ({
  sessionId: a.session.id,
  termId: a.term.id,
  classId: a.class.id,
  arm: "A",
  kind: "lesson",
  day: 1,
  period: "Period 1",
  startTime: "08:00",
  endTime: "08:40",
  subjectId: a.subject.id,
  staffId: a.staff.id,
  status: "active",
  reason: "Approved weekly timetable",
  ...extra,
});
const create = (extra = {}, user = a.admin) =>
  call("post", "/api/school/timetable", input(extra), user);
const query = (extra = {}) =>
  new URLSearchParams({
    sessionId: a.session.id,
    termId: a.term.id,
    ...extra,
  }).toString();
const read = (base, user, extra = {}) =>
  call("get", `${base}?${query(extra)}`, undefined, user);
async function fixture(label) {
  const school = await School.create({
    name: label,
    city: "Lagos",
    country: "Nigeria",
    schoolType: "Primary",
    createdBy: platform._id,
  });
  const admin = await User.create({
    name: label + " Admin",
    email: `${label}@timetable.test`,
    role: "school_admin",
    schoolId: school._id,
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
    arms: ["A", "B"],
    capacity: 40,
  });
  const otherClass = await SchoolClass.create({
    schoolId: school._id,
    name: "Primary 2",
    arms: [],
    capacity: 40,
  });
  const subject = await Subject.create({
    schoolId: school._id,
    classId: schoolClass._id,
    name: "Mathematics",
    code: "MTH",
  });
  const otherSubject = await Subject.create({
    schoolId: school._id,
    classId: otherClass._id,
    name: "English",
    code: "ENG",
  });
  const staffBase = {
    schoolId: school._id,
    email: `teacher-${label}@timetable.test`,
    phone: "08012345678",
    employmentDate: "2020-01-01",
    department: "Primary",
    designation: "Teacher",
    employmentType: "full_time",
    category: "teaching",
    classIds: [schoolClass._id, otherClass._id],
    subjectIds: [subject._id, otherSubject._id],
    createdBy: admin._id,
    updatedBy: admin._id,
  };
  const staff = await Staff.create({
    ...staffBase,
    employeeId: "T1",
    fullName: label + " Teacher",
    assignmentMode: "explicit",
  });
  const otherStaff = await Staff.create({
    ...staffBase,
    employeeId: "T2",
    email: `other-${label}@timetable.test`,
    fullName: label + " Other Teacher",
  });
  const assignments = await TeacherAssignment.create(
    [term, otherTerm].flatMap((period) => [
      {
        schoolId: school._id,
        staffId: staff._id,
        sessionId: session._id,
        termId: period._id,
        classId: schoolClass._id,
        arm: "A",
        kind: "teaching",
        subjectId: subject._id,
        createdBy: admin._id,
        updatedBy: admin._id,
      },
      {
        schoolId: school._id,
        staffId: staff._id,
        sessionId: session._id,
        termId: period._id,
        classId: schoolClass._id,
        arm: "B",
        kind: "teaching",
        subjectId: subject._id,
        createdBy: admin._id,
        updatedBy: admin._id,
      },
      {
        schoolId: school._id,
        staffId: staff._id,
        sessionId: session._id,
        termId: period._id,
        classId: otherClass._id,
        arm: "",
        kind: "teaching",
        subjectId: otherSubject._id,
        createdBy: admin._id,
        updatedBy: admin._id,
      },
    ]),
  );
  const teacher = await User.create({
    schoolId: school._id,
    role: "teacher",
    staffId: staff._id,
    name: staff.fullName,
    email: staff.email,
    passwordHash: platform.passwordHash,
  });
  const studentBase = {
    schoolId: school._id,
    firstName: "Ada",
    lastName: label,
    admissionNumber: "ADM1",
    dateOfBirth: "2020-01-01",
    gender: "not_specified",
    address: "Private address",
    admissionDate: "2026-09-01",
    sessionId: session._id,
    classId: schoolClass._id,
    arm: "A",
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
    role: "student",
    studentId: student._id,
    name: "Ada",
    email: `pupil-${label}@portal.invalid`,
    passwordHash: platform.passwordHash,
  });
  const guardian = await Guardian.create({
    schoolId: school._id,
    fullName: "Verified Guardian",
    primaryPhone: "08012345678",
    address: "Private home",
    createdBy: admin._id,
    updatedBy: admin._id,
  });
  await StudentGuardian.create(
    [student, sibling].map((s) => ({
      schoolId: school._id,
      guardianId: guardian._id,
      studentId: s._id,
      relationship: "guardian",
      portalVerified: true,
      createdBy: admin._id,
      updatedBy: admin._id,
    })),
  );
  const parent = await User.create({
    schoolId: school._id,
    role: "parent",
    guardianId: guardian._id,
    name: guardian.fullName,
    email: `parent-${label}@timetable.test`,
    passwordHash: platform.passwordHash,
  });
  return {
    school,
    admin,
    session,
    term,
    otherTerm,
    class: schoolClass,
    otherClass,
    subject,
    otherSubject,
    staff,
    otherStaff,
    teacher,
    student,
    sibling,
    pupil,
    guardian,
    parent,
    assignments,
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
      email: "platform@timetable.test",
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

test("administrators create term-scoped lessons using trusted class, subject and teacher names", async () => {
  const result = await create();
  assert.equal(result.status, 201, JSON.stringify(result.body));
  entry = result.body.record;
  assert.equal(entry.className, a.class.name);
  assert.equal(entry.staffName, a.staff.fullName);
  assert.equal(entry.subjectName, a.subject.name);
  assert.equal(entry.startTime, "08:00");
  const context = await call("get", "/api/school/timetable/context");
  assert.equal(context.status, 200);
  assert(!JSON.stringify(context.body).includes(a.staff.email));
  assert(!JSON.stringify(context.body).includes(b.staff.fullName));
});
test("class/arm and teacher interval collisions fail while adjacent periods, different days and independent arms work", async () => {
  for (const times of [
    ["08:10", "08:20"],
    ["07:50", "08:10"],
    ["08:30", "09:00"],
    ["07:00", "09:00"],
  ])
    assert.equal(
      (
        await create({
          startTime: times[0],
          endTime: times[1],
          staffId: a.otherStaff.id,
        })
      ).status,
      409,
    );
  assert.equal((await create({ arm: "B" })).body.code, "TIMETABLE_CONFLICT");
  assert.equal(
    (await create({ arm: "B", staffId: a.otherStaff.id })).status,
    201,
  );
  assert.equal(
    (await create({ startTime: "08:40", endTime: "09:20" })).status,
    201,
  );
  assert.equal((await create({ day: 2 })).status, 201);
});
test("breaks reserve class time without consuming a teacher or accepting subject/teacher fields", async () => {
  assert.equal(
    (
      await create({
        kind: "break",
        subjectId: null,
        staffId: null,
        startTime: "08:20",
        endTime: "08:30",
        period: "Recess",
      })
    ).status,
    409,
  );
  const result = await create({
    kind: "break",
    subjectId: null,
    staffId: null,
    startTime: "09:20",
    endTime: "09:40",
    period: "Recess",
  });
  assert.equal(result.status, 201);
  breakEntry = result.body.record;
  assert.equal(
    (await create({ startTime: "09:30", endTime: "10:00" })).status,
    409,
  );
  assert.equal(
    (
      await create({
        kind: "break",
        period: "Bad break",
        startTime: "10:00",
        endTime: "10:20",
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await create({
        classId: a.otherClass.id,
        arm: "",
        subjectId: a.otherSubject.id,
        startTime: "09:20",
        endTime: "09:40",
      })
    ).status,
    201,
  );
});
test("same weekly slots can be reused in disjoint terms but overlapping academic calendars cannot double-book a teacher", async () => {
  assert.equal((await create({ termId: a.otherTerm.id })).status, 201);
  const overlapSession = await AcademicSession.create({
    schoolId: a.school._id,
    name: "Overlapping calendar",
    startDate: "2026-10-01",
    endDate: "2027-08-01",
  });
  const overlapTerm = await AcademicTerm.create({
    schoolId: a.school._id,
    sessionId: overlapSession._id,
    name: "First Term",
    startDate: "2026-10-01",
    endDate: "2026-12-20",
  });
  assert.equal(
    (
      await create({
        sessionId: overlapSession.id,
        termId: overlapTerm.id,
        staffId: a.otherStaff.id,
        arm: "B",
      })
    ).status,
    409,
  );
});
test("strict validation rejects invalid times, periods, references, class arms and assignment escalation", async () => {
  for (const extra of [
    { day: 0 },
    { day: 8 },
    { day: 1.5 },
    { startTime: "8:00" },
    { endTime: "24:01" },
    { startTime: "09:00", endTime: "08:00" },
    { startTime: "08:00", endTime: "08:00" },
    { period: "" },
    { schoolId: b.school.id },
    { createdBy: platform.id },
    { staffName: "Forged" },
    { subjectId: null },
    { staffId: null },
    { classId: b.class.id },
    { subjectId: b.subject.id },
    { staffId: b.staff.id },
    { arm: "C" },
    { subjectId: a.otherSubject.id },
    { termId: b.term.id },
    { sessionId: b.session.id },
    { kind: "lunch" },
  ]) {
    const result = await create({ ...extra, day: extra.day ?? 4 });
    assert(
      [400, 404].includes(result.status),
      JSON.stringify({ extra, status: result.status, body: result.body }),
    );
  }
  await TeacherAssignment.updateMany(
    { schoolId: a.school._id, staffId: a.staff._id, classId: a.otherClass._id },
    { $set: { status: "inactive" } },
  );
  assert.equal(
    (
      await create({
        classId: a.otherClass.id,
        arm: "",
        subjectId: a.otherSubject.id,
        day: 4,
      })
    ).status,
    400,
  );
  await TeacherAssignment.updateMany(
    { schoolId: a.school._id, staffId: a.staff._id, classId: a.otherClass._id },
    { $set: { status: "active" } },
  );
  await SchoolClass.updateOne(
    { _id: a.class._id },
    { $set: { inactiveArms: ["B"] } },
  );
  assert.equal((await create({ arm: "B", day: 4 })).status, 400);
  await SchoolClass.updateOne(
    { _id: a.class._id },
    { $set: { inactiveArms: [] } },
  );
  await Subject.updateOne(
    { _id: a.subject._id },
    { $set: { status: "inactive" } },
  );
  assert.equal((await create({ day: 4 })).status, 400);
  await Subject.updateOne(
    { _id: a.subject._id },
    { $set: { status: "active" } },
  );
});
test("concurrent cross-class requests serialize the teacher overlap check", async () => {
  const results = await Promise.all([
    create({ day: 3, startTime: "11:00", endTime: "11:40" }),
    create({
      day: 3,
      classId: a.otherClass.id,
      arm: "",
      subjectId: a.otherSubject.id,
      startTime: "11:00",
      endTime: "11:40",
    }),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  assert.equal(
    await TimetableEntry.countDocuments({
      schoolId: a.school._id,
      staffId: a.staff._id,
      day: 3,
      startMinute: 660,
    }),
    1,
  );
});
test("editing is revision checked, conflict-safe, audited and cannot silently move academic periods", async () => {
  const update = (extra) =>
    call(
      "put",
      `/api/school/timetable/${entry._id}`,
      input({ revision: entry.revision, ...extra }),
    );
  assert.equal((await update({ revision: 0 })).status, 400);
  assert.equal((await update({ revision: 99 })).status, 409);
  assert.equal(
    (await update({ startTime: "09:25", endTime: "09:35" })).status,
    409,
  );
  assert.equal((await update({ termId: a.otherTerm.id })).status, 400);
  const result = await update({
    period: "Mathematics period",
    startTime: "07:20",
    endTime: "08:00",
  });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  entry = result.body.record;
  assert.equal(entry.revision, 2);
  const history = await call("get", `/api/school/timetable/${entry._id}/audit`);
  assert.equal(history.status, 200);
  assert.equal(history.body.records.length, 2);
  assert.equal(history.body.records[0].actorId, a.admin.id);
  const before = await TimetableEntry.findById(entry._id);
  assert.equal(before.startMinute, 440);
});
test("teacher reads only their valid lessons and relevant class breaks, without widening assignment permissions", async () => {
  const result = await read("/api/teacher/timetable", a.teacher);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert(result.body.records.some((r) => r._id === entry._id));
  assert(result.body.records.some((r) => r._id === breakEntry._id));
  assert(
    !result.body.records.some((r) => r.staffId && r.staffId !== a.staff.id),
  );
  assert(!JSON.stringify(result.body).includes(a.otherStaff.fullName));
  assert.equal(
    (
      await read("/api/teacher/timetable", a.teacher, {
        staffId: a.otherStaff.id,
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await read("/api/teacher/timetable", a.teacher, {
        sessionId: b.session.id,
        termId: b.term.id,
      })
    ).status,
    404,
  );
});
test("student and verified parent views derive placement and academic session on the server, independently for siblings", async () => {
  const student = await read("/api/student/timetable", a.pupil);
  assert.equal(student.status, 200);
  assert(student.body.records.length);
  assert(
    student.body.records.every(
      (r) => r.classId === a.class.id && r.arm === "A",
    ),
  );
  const parent = await read(
    `/api/parent/children/${a.student.id}/timetable`,
    a.parent,
  );
  assert.deepEqual(parent.body.records, student.body.records);
  const sibling = await read(
    `/api/parent/children/${a.sibling.id}/timetable`,
    a.parent,
  );
  assert(sibling.body.records.every((r) => r.arm === "B"));
  assert(!sibling.body.records.some((r) => r._id === entry._id));
  assert.equal(
    (
      await read("/api/student/timetable", a.pupil, {
        classId: a.otherClass.id,
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await read("/api/student/timetable", a.pupil, {
        sessionId: b.session.id,
        termId: b.term.id,
      })
    ).status,
    404,
  );
  assert.equal(
    (await read(`/api/parent/children/${b.student.id}/timetable`, a.parent))
      .status,
    404,
  );
  await StudentGuardian.updateOne(
    { guardianId: a.guardian._id, studentId: a.student._id },
    { $set: { portalVerified: false } },
  );
  assert.equal(
    (await read(`/api/parent/children/${a.student.id}/timetable`, a.parent))
      .status,
    404,
  );
  await StudentGuardian.updateOne(
    { guardianId: a.guardian._id, studentId: a.student._id },
    { $set: { portalVerified: true } },
  );
});
test("all non-admin roles and untrusted origins are denied writes; foreign entries and filters stay isolated", async () => {
  for (const user of [a.teacher, a.pupil, a.parent, platform])
    for (const method of ["post", "put", "delete"]) {
      const path =
        "/api/school/timetable" + (method === "post" ? "" : "/" + entry._id);
      assert.equal(
        (await call(method, path, input({ revision: entry.revision }), user))
          .status,
        403,
      );
    }
  assert.equal(
    (
      await request(app)
        .post("/api/school/timetable")
        .set("Cookie", cookie(a.admin))
        .send(input())
    ).status,
    403,
  );
  assert.equal(
    (await request(app).get("/api/school/timetable/context")).status,
    401,
  );
  for (const suffix of ["", "/audit"])
    assert.equal(
      (
        await call(
          suffix ? "get" : "put",
          `/api/school/timetable/${entry._id}${suffix}`,
          suffix ? undefined : input({ revision: entry.revision }),
          b.admin,
        )
      ).status,
      404,
    );
  assert.equal(
    (await read("/api/school/timetable", a.admin, { classId: b.class.id }))
      .status,
    404,
  );
  assert.equal(
    (await read("/api/school/timetable", a.admin, { staffId: b.staff.id }))
      .status,
    404,
  );
  await User.updateOne(
    { _id: a.admin._id },
    { $set: { mustChangePassword: true } },
  );
  assert.equal((await create({ day: 5 })).status, 403);
  await User.updateOne(
    { _id: a.admin._id },
    { $set: { mustChangePassword: false } },
  );
});
test("assignment revocation, staff/class deactivation and student transfers affect portal reads immediately", async () => {
  const assignment = a.assignments.find(
    (r) =>
      String(r.termId) === a.term.id &&
      String(r.classId) === a.class.id &&
      r.arm === "A",
  );
  await TeacherAssignment.updateOne(
    { _id: assignment._id },
    { $set: { status: "inactive" } },
  );
  assert(
    !(await read("/api/student/timetable", a.pupil)).body.records.some(
      (r) => r.staffId === a.staff.id,
    ),
  );
  assert(
    !(await read("/api/teacher/timetable", a.teacher)).body.records.some(
      (r) => r._id === entry._id,
    ),
  );
  await TeacherAssignment.updateOne(
    { _id: assignment._id },
    { $set: { status: "active" } },
  );
  await Staff.updateOne({ _id: a.staff._id }, { $set: { status: "inactive" } });
  assert.equal((await read("/api/teacher/timetable", a.teacher)).status, 403);
  assert(
    !(await read("/api/student/timetable", a.pupil)).body.records.some(
      (r) => r.staffId === a.staff.id,
    ),
  );
  await Staff.updateOne({ _id: a.staff._id }, { $set: { status: "active" } });
  await Student.updateOne({ _id: a.student._id }, { $set: { arm: "B" } });
  assert(
    (await read("/api/student/timetable", a.pupil)).body.records.every(
      (r) => r.arm === "B",
    ),
  );
  await Student.updateOne({ _id: a.student._id }, { $set: { arm: "A" } });
  await SchoolClass.updateOne(
    { _id: a.class._id },
    { $set: { status: "inactive" } },
  );
  assert.equal(
    (await read("/api/student/timetable", a.pupil)).body.records.length,
    0,
  );
  await SchoolClass.updateOne(
    { _id: a.class._id },
    { $set: { status: "active" } },
  );
  await School.updateOne(
    { _id: a.school._id },
    { $set: { status: "suspended" } },
  );
  for (const [base, user] of [
    ["/api/school/timetable", a.admin],
    ["/api/teacher/timetable", a.teacher],
    ["/api/student/timetable", a.pupil],
    [`/api/parent/children/${a.student.id}/timetable`, a.parent],
  ])
    assert.equal((await read(base, user)).status, 403);
  await School.updateOne({ _id: a.school._id }, { $set: { status: "active" } });
});
test("cancellation retains history, removes portal rows, and reactivation must pass conflict checks", async () => {
  const cancelled = await call("delete", `/api/school/timetable/${entry._id}`, {
    revision: entry.revision,
    reason: "Replaced lesson slot",
  });
  assert.equal(cancelled.status, 200);
  const inactive = cancelled.body.record;
  assert.equal(await TimetableEntry.countDocuments({ _id: entry._id }), 1);
  assert(
    !(await read("/api/student/timetable", a.pupil)).body.records.some(
      (r) => r._id === entry._id,
    ),
  );
  assert.equal(
    (
      await create({
        period: "Replacement",
        startTime: "07:20",
        endTime: "08:00",
        staffId: a.otherStaff.id,
      })
    ).status,
    201,
  );
  assert.equal(
    (
      await call(
        "put",
        `/api/school/timetable/${entry._id}`,
        input({
          revision: inactive.revision,
          startTime: "07:20",
          endTime: "08:00",
        }),
      )
    ).status,
    409,
  );
  assert.equal(
    await TimetableAudit.countDocuments({
      timetableId: entry._id,
      action: "cancelled",
    }),
    1,
  );
  assert(
    (
      await read("/api/school/timetable", a.admin, { status: "all" })
    ).body.records.some((r) => r._id === entry._id && r.status === "inactive"),
  );
});

if (process.env.TIMETABLE_BROWSER === "1")
  test(
    "timetable editor, role views, mobile switching and A4 PDF work in a real browser",
    { timeout: 90000 },
    async () => {
      const { verifyTimetableUI } =
        await import("../../scripts/verify-timetable-ui.js");
      const result = await verifyTimetableUI({
        config,
        fixture: a,
        cookies: {
          admin: cookie(a.admin),
          teacher: cookie(a.teacher),
          student: cookie(a.pupil),
          parent: cookie(a.parent),
        },
      });
      assert.equal(result.checks, 12);
      console.log(`Timetable browser evidence: ${result.evidence}`);
    },
  );
