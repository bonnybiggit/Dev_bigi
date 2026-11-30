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
import { AcademicSession } from "../src/models/AcademicSession.js";
import { AcademicTerm } from "../src/models/AcademicTerm.js";
import { SchoolClass } from "../src/models/SchoolClass.js";
import { Subject } from "../src/models/Subject.js";
import { Attendance } from "../src/models/Attendance.js";
import { Invoice } from "../src/models/Finance.js";
import { Examination } from "../src/models/Examination.js";
import { ReportCard } from "../src/models/Result.js";
import {
  HomeworkAssignment,
  HomeworkSubmission,
} from "../src/models/Homework.js";
import { reportCsv, decimalMoney } from "../src/services/managementReports.js";
const config = {
  NODE_ENV: "test",
  JWT_SECRET: "management-report-test-secret-more-than-32",
  FRONTEND_ORIGIN: "http://localhost:5173",
  BACKUPS_ENABLED: false,
};
let mongo, app, a, b, platform;
const cookie = (user) =>
  `dev_bigi_session=${jwt.sign({ version: user.sessionVersion || 0 }, config.JWT_SECRET, { subject: String(user._id), issuer: "dev-bigi", audience: "dev-bigi-web", expiresIn: "1h" })}`;
const get = (query = {}, user = a.admin, suffix = "") =>
  request(app)
    .get("/api/school/reports" + suffix)
    .query(query)
    .set("Cookie", cookie(user));
const scoped = (extra) => ({
  sessionId: a.session.id,
  termId: a.term.id,
  ...extra,
});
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
    email: `${label}@reports.test`,
    passwordHash: platform.passwordHash,
  });
  const session = await AcademicSession.create({
    schoolId: school._id,
    name: "2026/2027",
    startDate: "2026-09-01",
    endDate: "2027-07-31",
    status: "active",
  });
  const [term, term2] = await AcademicTerm.create([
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
    }),
    otherClass = await SchoolClass.create({
      schoolId: school._id,
      name: "Primary 2",
      capacity: 40,
    });
  const subject = await Subject.create({
    schoolId: school._id,
    classId: schoolClass._id,
    name: "Mathematics",
  });
  const base = {
    schoolId: school._id,
    sessionId: session._id,
    classId: schoolClass._id,
    arm: "A",
    firstName: "PRIVATE-STUDENT",
    lastName: label,
    admissionNumber: "ADM1",
    dateOfBirth: "2020-01-01",
    gender: "not_specified",
    address: "DO-NOT-EXPORT-ADDRESS",
    admissionDate: "2026-10-01",
    admissionStatus: "admitted",
    createdBy: admin._id,
    updatedBy: admin._id,
  };
  const students = await Student.create([
    base,
    {
      ...base,
      admissionNumber: "ADM2",
      arm: "B",
      status: "inactive",
      admissionDate: "2026-11-01",
    },
    {
      ...base,
      admissionNumber: "ADM3",
      status: "archived",
      admissionDate: "2026-09-01",
    },
    { ...base, admissionNumber: "ADM4", classId: otherClass._id, arm: "" },
  ]);
  const staffBase = {
    schoolId: school._id,
    employeeId: "T1",
    email: `teacher-${label}@reports.test`,
    fullName: "PRIVATE-STAFF",
    phone: "08012345678",
    employmentDate: "2019-01-01",
    department: "Primary",
    designation: "Teacher",
    employmentType: "full_time",
    category: "teaching",
    createdBy: admin._id,
    updatedBy: admin._id,
  };
  const staff = await Staff.create(staffBase),
    otherStaff = await Staff.create({
      ...staffBase,
      employeeId: "S2",
      email: `other-${label}@reports.test`,
      category: "non_teaching",
      department: "Office",
      status: "inactive",
      employmentDate: "2021-01-01",
    });
  const teacher = await User.create({
    schoolId: school._id,
    staffId: staff._id,
    role: "teacher",
    name: staff.fullName,
    email: staff.email,
    passwordHash: platform.passwordHash,
  });
  const pupil = await User.create({
    schoolId: school._id,
    studentId: students[0]._id,
    role: "student",
    name: students[0].firstName,
    email: `student-${label}@portal.invalid`,
    passwordHash: platform.passwordHash,
  });
  const guardian = await Guardian.create({
    schoolId: school._id,
    fullName: "Parent",
    primaryPhone: "08012345678",
    address: "Private home",
    createdBy: admin._id,
    updatedBy: admin._id,
  });
  const parent = await User.create({
    schoolId: school._id,
    guardianId: guardian._id,
    role: "parent",
    name: "Parent",
    email: `parent-${label}@reports.test`,
    passwordHash: platform.passwordHash,
  });
  const attendanceBase = {
    schoolId: school._id,
    sessionId: session._id,
    classId: schoolClass._id,
    className: "Primary 1",
    arm: "A",
    personName: "PRIVATE-STUDENT",
    identifier: "ADM1",
    createdBy: admin._id,
    updatedBy: admin._id,
    createdByName: "Admin",
    updatedByName: "Admin",
  };
  await Attendance.create(
    ["present", "late", "absent", "excused"].map((status, i) => ({
      ...attendanceBase,
      kind: "student",
      personId: students[0]._id,
      date: `2026-10-${10 + i}`,
      status,
    })),
  );
  await Attendance.create([
    {
      ...attendanceBase,
      kind: "staff",
      personId: staff._id,
      classId: null,
      sessionId: null,
      category: "teaching",
      date: "2026-10-10",
      status: "present",
    },
    {
      ...attendanceBase,
      kind: "staff",
      personId: otherStaff._id,
      classId: null,
      sessionId: null,
      category: "non_teaching",
      date: "2026-10-11",
      status: "absent",
    },
  ]);
  const categoryId = new mongoose.Types.ObjectId(),
    structureId = new mongoose.Types.ObjectId(),
    invoiceBase = {
      schoolId: school._id,
      sessionId: session._id,
      termId: term._id,
      classId: schoolClass._id,
      sessionName: session.name,
      termName: term.name,
      className: schoolClass.name,
      feeStructureId: structureId,
      createdBy: admin._id,
    };
  await Invoice.create([
    {
      ...invoiceBase,
      studentId: students[0]._id,
      reference: "INV1",
      billedMinor: 10001,
      discountMinor: 1001,
      adjustmentMinor: -1000,
      paidMinor: 3000,
      balanceMinor: 5000,
      lines: [
        {
          categoryId,
          categoryName: 'Tuition, "Core"',
          amountMinor: 10001,
          compulsory: true,
        },
      ],
    },
    {
      ...invoiceBase,
      studentId: students[1]._id,
      reference: "INV2",
      billedMinor: 20000,
      paidMinor: 20000,
      balanceMinor: 0,
      lines: [
        {
          categoryId,
          categoryName: 'Tuition, "Core"',
          amountMinor: 20000,
          compulsory: true,
        },
      ],
    },
  ]);
  const exam = await Examination.create({
    schoolId: school._id,
    sessionId: session._id,
    termId: term._id,
    classId: schoolClass._id,
    className: schoolClass.name,
    name: "Published assessment",
    status: "published",
    publicationNumber: 2,
  });
  const draft = await Examination.create({
    schoolId: school._id,
    sessionId: session._id,
    termId: term._id,
    classId: schoolClass._id,
    name: "Draft assessment",
    status: "draft",
    publicationNumber: 1,
  });
  const cardBase = {
    schoolId: school._id,
    examinationId: exam._id,
    publishedBy: admin._id,
  };
  await ReportCard.create([
    {
      ...cardBase,
      studentId: students[0]._id,
      publication: 2,
      snapshot: {
        className: schoolClass.name,
        arm: "A",
        overallAverageHundredths: 8000,
        studentName: "DO-NOT-EXPORT-NAME",
      },
      createdAt: new Date("2026-10-11"),
    },
    {
      ...cardBase,
      studentId: students[1]._id,
      publication: 2,
      snapshot: {
        className: schoolClass.name,
        arm: "B",
        overallAverageHundredths: 6000,
      },
      createdAt: new Date("2026-11-11"),
    },
    {
      ...cardBase,
      studentId: students[0]._id,
      publication: 1,
      snapshot: { arm: "A", overallAverageHundredths: 9900 },
    },
    {
      ...cardBase,
      examinationId: draft._id,
      studentId: students[0]._id,
      publication: 1,
      snapshot: { arm: "A", overallAverageHundredths: 10000 },
    },
  ]);
  const hwBase = {
    schoolId: school._id,
    staffId: staff._id,
    sessionId: session._id,
    termId: term._id,
    classId: schoolClass._id,
    subjectId: subject._id,
    className: schoolClass.name,
    title: "Homework",
    instructions: "PRIVATE-INSTRUCTIONS",
    maxScore: 10,
    createdBy: teacher._id,
    updatedBy: teacher._id,
  };
  const homework = await HomeworkAssignment.create([
    {
      ...hwBase,
      status: "published",
      arm: "A",
      cohortIds: [students[0]._id, students[2]._id],
      deadline: new Date("2026-10-31"),
    },
    {
      ...hwBase,
      status: "closed",
      arm: "B",
      cohortIds: [students[1]._id],
      deadline: new Date("2026-11-30"),
    },
    {
      ...hwBase,
      status: "draft",
      arm: "A",
      cohortIds: [students[0]._id],
      deadline: new Date("2026-10-31"),
    },
  ]);
  await HomeworkSubmission.create([
    {
      schoolId: school._id,
      homeworkId: homework[0]._id,
      studentId: students[0]._id,
      text: "DO-NOT-EXPORT-WORK",
      status: "graded",
      assignmentRevision: 1,
      submittedAt: new Date("2026-10-30"),
      late: false,
      score: 9,
    },
    {
      schoolId: school._id,
      homeworkId: homework[1]._id,
      studentId: students[1]._id,
      text: "PRIVATE-WORK",
      status: "returned",
      assignmentRevision: 1,
      submittedAt: new Date("2026-12-01"),
      late: true,
    },
  ]);
  return {
    school,
    admin,
    session,
    term,
    term2,
    class: schoolClass,
    otherClass,
    subject,
    students,
    studentBase: base,
    staff,
    otherStaff,
    teacher,
    pupil,
    parent,
    exam,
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
      email: "platform@reports.test",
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
test("management reporting and exports retain existing active School Administrator permissions", async () => {
  for (const suffix of ["", "/context", "/export.csv"]) {
    assert.equal(
      (await request(app).get("/api/school/reports" + suffix)).status,
      401,
    );
    for (const user of [a.teacher, a.pupil, a.parent, platform])
      assert.equal((await get({}, user, suffix)).status, 403);
  }
  const c = await get({}, a.admin, "/context");
  assert.equal(c.status, 200);
  assert(!JSON.stringify(c.body).includes(b.class.id));
  await User.updateOne(
    { _id: a.admin._id },
    { $set: { mustChangePassword: true } },
  );
  assert.equal((await get()).status, 403);
  await User.updateOne(
    { _id: a.admin._id },
    { $set: { mustChangePassword: false } },
  );
  await School.updateOne(
    { _id: a.school._id },
    { $set: { status: "suspended" } },
  );
  assert.equal((await get({}, a.admin, "/export.csv")).status, 403);
  await School.updateOne({ _id: a.school._id }, { $set: { status: "active" } });
});
test("enrolment totals and current placement/status/admission filters exclude other schools and personal fields", async () => {
  const r = await get();
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.totals, {
    total: 4,
    active: 2,
    inactive: 1,
    archived: 1,
  });
  assert.equal(r.body.rowCount, 3);
  assert(!JSON.stringify(r.body).includes("PRIVATE-STUDENT"));
  assert(!JSON.stringify(r.body).includes("DO-NOT-EXPORT"));
  const f = await get({
    kind: "students",
    sessionId: a.session.id,
    classId: a.class.id,
    arm: "A",
    from: "2026-10-01",
    to: "2026-10-31",
    status: "active",
  });
  assert.equal(f.body.totals.total, 1);
  assert.equal(f.body.rows.length, 1);
});
test("staff analytics use current department/category profiles without contact data", async () => {
  const r = await get({ kind: "staff" });
  assert.deepEqual(r.body.totals, { total: 2, active: 1, inactive: 1 });
  assert(!JSON.stringify(r.body).includes("08012345678"));
  assert(!JSON.stringify(r.body).includes("PRIVATE-STAFF"));
  const f = await get({
    kind: "staff",
    staffCategory: "non_teaching",
    status: "inactive",
    from: "2020-01-01",
    to: "2022-01-01",
  });
  assert.equal(f.body.totals.total, 1);
});
test("attendance preserves historical placement and existing percentage/term date rules", async () => {
  const r = await get(scoped({ kind: "attendance" }));
  assert.equal(r.body.totals.totalRecorded, 4);
  assert.equal(r.body.totals.attendancePercentage, 66.67);
  const f = await get(
    scoped({ kind: "attendance", from: "2026-10-10", to: "2026-10-11" }),
  );
  assert.equal(f.body.totals.totalRecorded, 2);
  assert.equal(f.body.totals.attendancePercentage, 100);
  await Student.updateOne(
    { _id: a.students[0]._id },
    { $set: { classId: a.otherClass._id, arm: "" } },
  );
  assert.equal(
    (await get(scoped({ kind: "attendance", classId: a.class.id, arm: "A" })))
      .body.totals.totalRecorded,
    4,
  );
  await Student.updateOne(
    { _id: a.students[0]._id },
    { $set: { classId: a.class._id, arm: "A" } },
  );
  const staff = await get({ kind: "attendance", attendanceKind: "staff" });
  assert.equal(staff.body.totals.totalRecorded, 2);
  assert.equal(staff.body.totals.attendancePercentage, 50);
  const empty = await get({
    kind: "attendance",
    termId: a.term2.id,
    from: "2026-10-01",
    to: "2026-10-31",
  });
  assert.equal(empty.body.totals.totalRecorded, 0);
  assert.equal(empty.body.totals.attendancePercentage, null);
});
test("finance reuses exact net invoice totals, status filters and class/term/category allocations", async () => {
  for (const groupBy of ["class", "term", "category"]) {
    const r = await get(scoped({ kind: "finance", groupBy }));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.totals, {
      billedMinor: "30001",
      discountMinor: "1001",
      adjustmentMinor: "-1000",
      paidMinor: "23000",
      balanceMinor: "5000",
    });
    assert.equal(r.body.rows.length, 1);
    assert.equal(r.body.rows[0].balanceMinor, "5000");
    assert(!JSON.stringify(r.body).includes("studentId"));
  }
  assert.equal(
    (await get(scoped({ kind: "finance", status: "paid" }))).body.totals
      .paidMinor,
    "20000",
  );
  assert.equal(
    (await get(scoped({ kind: "finance", status: "outstanding" }))).body.totals
      .balanceMinor,
    "5000",
  );
});
test("result analytics count only current published report cards and weight averages by scored cards", async () => {
  const r = await get(scoped({ kind: "results" }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.totals, {
    reports: 2,
    scoredReports: 2,
    averagePercent: 70,
    highestPercent: 80,
    lowestPercent: 60,
  });
  const f = await get(
    scoped({
      kind: "results",
      arm: "A",
      classId: a.class.id,
      from: "2026-10-01",
      to: "2026-10-31",
    }),
  );
  assert.equal(f.body.totals.reports, 1);
  assert.equal(f.body.totals.averagePercent, 80);
  const blank = await ReportCard.create({
    schoolId: a.school._id,
    examinationId: a.exam._id,
    studentId: a.students[2]._id,
    publication: 2,
    publishedBy: a.admin._id,
    snapshot: { arm: "A", className: "Primary 1" },
  });
  const unscored = await get(scoped({ kind: "results" }));
  assert.equal(unscored.body.totals.reports, 3);
  assert.equal(unscored.body.totals.scoredReports, 2);
  assert.equal(unscored.body.totals.averagePercent, 70);
  await ReportCard.deleteOne({ _id: blank._id });
});
test("homework analytics use recipient snapshots and latest submitted/returned/graded state", async () => {
  const r = await get(scoped({ kind: "homework" }));
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.totals, {
    assignments: 2,
    expected: 3,
    submitted: 2,
    graded: 1,
    returned: 1,
    late: 1,
    missing: 1,
    completionPercentage: 66.67,
  });
  assert(!JSON.stringify(r.body).includes("DO-NOT-EXPORT-WORK"));
  assert(!JSON.stringify(r.body).includes("PRIVATE-INSTRUCTIONS"));
  const f = await get(
    scoped({ kind: "homework", from: "2026-10-01", to: "2026-10-31" }),
  );
  assert.equal(f.body.totals.assignments, 1);
  assert.equal(f.body.totals.completionPercentage, 50);
});
test("filters fail closed for foreign references, mismatched periods, invalid dates and unsupported combinations", async () => {
  for (const key of ["sessionId", "termId", "classId"])
    assert.equal(
      (
        await get({
          kind: "attendance",
          [key]:
            key === "classId"
              ? b.class.id
              : key === "termId"
                ? b.term.id
                : b.session.id,
        })
      ).status,
      404,
    );
  const secondSession = await AcademicSession.create({
    schoolId: a.school._id,
    name: "2027/2028",
    startDate: "2027-09-01",
    endDate: "2028-07-31",
  });
  assert.equal(
    (
      await get({
        kind: "results",
        sessionId: secondSession.id,
        termId: a.term.id,
      })
    ).status,
    400,
  );
  for (const q of [
    { schoolId: b.school.id },
    { kind: "unknown" },
    { from: "2026-02-31", to: "2026-03-01" },
    { from: "2026-11-01", to: "2026-10-01" },
    { from: "2026-10-01" },
    { kind: "students", termId: a.term.id },
    { kind: "staff", classId: a.class.id },
    { kind: "attendance", attendanceKind: "staff", sessionId: a.session.id },
    { kind: "finance", from: "2026-10-01", to: "2026-10-31" },
    { kind: "finance", arm: "A", classId: a.class.id },
    { kind: "results", status: "active" },
    { groupBy: "category" },
    { arm: "A" },
  ])
    assert.equal((await get(q)).status, 400, JSON.stringify(q));
});
test("CSV exports quote delimiters, neutralize formulas, preserve signed exact money and carry applied filters", async () => {
  const r = await get(
    scoped({ kind: "finance", groupBy: "category" }),
    a.admin,
    "/export.csv",
  );
  assert.equal(r.status, 200);
  assert.match(r.headers["content-disposition"], /^attachment;/);
  assert.match(r.headers["content-type"], /text\/csv/);
  assert.equal(r.headers["cache-control"], "no-store");
  assert(r.text.includes('Tuition, ""Core""'));
  assert(r.text.includes('"-10.00"'));
  assert(r.text.includes('"300.01"'));
  assert(r.text.includes(a.session.name));
  assert.equal(decimalMoney("900719925474099301"), "9007199254740993.01");
  const data = {
    title: "Report",
    school: { name: "@School" },
    filters: {
      session: "All",
      term: "All",
      class: "All",
      arm: "All",
      from: "",
      to: "",
    },
    generatedAt: "2026-11-30",
    columns: [
      { key: "group", label: "Group", type: "text" },
      { key: "value", label: "Value", type: "money" },
    ],
    rows: [{ group: '\t=SUM(1,2)\n"quoted"', value: "-101" }],
  };
  const csv = reportCsv(data);
  assert(csv.startsWith("\ufeff"));
  assert(csv.includes('"\'@School"'));
  assert(csv.includes('"\'\t=SUM(1,2)\n""quoted"""'));
  assert(csv.includes('"-1.01"'));
});
test("JSON, A4 data and CSV contain every filtered group rather than silently limiting to a first page", async () => {
  const ids = [];
  for (let i = 0; i < 30; i++) {
    const c = await SchoolClass.create({
      schoolId: a.school._id,
      name: "Export group " + i,
      capacity: 10,
    });
    ids.push(c._id);
    await Student.create({
      ...a.studentBase,
      _id: new mongoose.Types.ObjectId(),
      classId: c._id,
      arm: "",
      admissionNumber: "EXPORT" + i,
    });
  }
  const r = await get();
  const csv = await get({}, a.admin, "/export.csv");
  assert.equal(r.body.rowCount, 33);
  for (let i = 0; i < 30; i++) assert(csv.text.includes("Export group " + i));
  assert.equal(r.body.totals.total, 34);
  await Student.deleteMany({ schoolId: a.school._id, classId: { $in: ids } });
  await SchoolClass.deleteMany({ schoolId: a.school._id, _id: { $in: ids } });
});
test("empty data yields explicit zero counts and null percentages without fabricated metrics", async () => {
  for (const kind of ["attendance", "finance", "results", "homework"]) {
    const r = await get({ kind, termId: a.term2.id });
    assert.equal(r.status, 200, kind);
    assert.equal(r.body.rowCount, 0);
    if (kind === "results") assert.equal(r.body.totals.averagePercent, null);
    if (kind === "homework")
      assert.equal(r.body.totals.completionPercentage, null);
  }
  const students = await get({
    kind: "students",
    from: "2030-01-01",
    to: "2030-12-31",
  });
  assert.equal(students.body.totals.total, 0);
});

if (process.env.MANAGEMENT_REPORTS_BROWSER === "1")
  test(
    "management filters, CSV controls, mobile layout, permissions and A4 output work in a browser",
    { timeout: 120000 },
    async () => {
      const { verifyManagementReportsUI } =
        await import("../../scripts/verify-management-reports-ui.js");
      const result = await verifyManagementReportsUI({
        config,
        fixture: a,
        cookies: { admin: cookie(a.admin), teacher: cookie(a.teacher) },
      });
      assert.equal(result.checks, 9);
      console.log(`Management report browser evidence: ${result.evidence}`);
    },
  );
