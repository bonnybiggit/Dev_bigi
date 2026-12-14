import jwt from "jsonwebtoken";
import { NotificationRead } from "../src/models/NotificationRead.js";
import { Announcement } from "../src/models/Announcement.js";
import { HomeworkAssignment } from "../src/models/Homework.js";
import { TimetableEntry } from "../src/models/Timetable.js";
import { deflateSync } from "node:zlib";
import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import request from "supertest";
import bcrypt from "bcrypt";
import { createApp } from "../src/app.js";
import { User } from "../src/models/User.js";
import { School } from "../src/models/School.js";
import { Student } from "../src/models/Student.js";
import { Staff } from "../src/models/Staff.js";
import { StudentPortalAudit } from "../src/models/StudentPortalAudit.js";
import { AcademicSession } from "../src/models/AcademicSession.js";
import { AcademicTerm } from "../src/models/AcademicTerm.js";
import { SchoolClass } from "../src/models/SchoolClass.js";
import { Subject } from "../src/models/Subject.js";
import { Attendance } from "../src/models/Attendance.js";
import { Examination } from "../src/models/Examination.js";
import { ReportCard } from "../src/models/Result.js";
import { Invoice, Payment } from "../src/models/Finance.js";
import { Guardian } from "../src/models/Guardian.js";
import { StudentGuardian } from "../src/models/StudentGuardian.js";
import { ParentPortalAudit, FeeClearance } from "../src/models/ParentPortal.js";
function chunk(type, data) {
  const bytes = Buffer.concat([Buffer.from(type), data]);
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  const size = Buffer.alloc(4),
    checksum = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([size, bytes, checksum]);
}

const config = {
  NODE_ENV: "test",
  JWT_SECRET: "student-portal-test-secret-over-32-characters",
  FRONTEND_ORIGIN: "http://localhost:5173",
};
let mongo,
  app,
  adminAgent,
  portal,
  school,
  foreignSchool,
  admin,
  student,
  peer,
  foreign,
  schoolClass,
  subject,
  session,
  term,
  exam,
  card,
  peerCard,
  foreignCard,
  invoice,
  payment,
  peerPayment,
  temp;
const write = (agent, method, path, data) =>
  agent[method](path).set("Origin", config.FRONTEND_ORIGIN).send(data);
const account = (action, person = student) =>
  write(
    adminAgent,
    "post",
    `/api/school/students/${person.id}/portal-account`,
    { action },
  );
const signin = (agent, password, person = student) =>
  write(agent, "post", "/api/auth/student-login", {
    schoolId: String(person.schoolId),
    admissionNumber: person.admissionNumber.toLowerCase(),
    password,
  });
const change = (
  agent,
  currentPassword,
  newPassword = "Student-password-123!",
) =>
  write(agent, "post", "/api/auth/change-password", {
    currentPassword,
    newPassword,
  });
before(
  async () => {
    mongo = await MongoMemoryReplSet.create({
      replSet: { count: 1 },
      instanceOpts: [{ launchTimeout: 60000 }],
    });
    await mongoose.connect(mongo.getUri());
    await Promise.all(
      [
        User,
        School,
        Student,
        Staff,
        StudentPortalAudit,
        AcademicSession,
        AcademicTerm,
        SchoolClass,
        Subject,
        Attendance,
        Examination,
        ReportCard,
        Invoice,
        Payment,
        Guardian,
        StudentGuardian,
        ParentPortalAudit,
        FeeClearance,
      ].map((m) => m.init()),
    );
    const passwordHash = await bcrypt.hash("Admin-password-123!", 4);
    const owner = await User.create({
      name: "Owner",
      email: "owner@student.test",
      role: "super_admin",
      passwordHash,
    });
    [school, foreignSchool] = await School.create(
      ["Our School", "Other School"].map((name) => ({
        name,
        city: "Lagos",
        country: "Nigeria",
        schoolType: "Primary",
        createdBy: owner._id,
      })),
    );
    admin = await User.create({
      name: "Administrator",
      email: "admin@student.test",
      schoolId: school._id,
      role: "school_admin",
      passwordHash,
    });
    session = await AcademicSession.create({
      schoolId: school._id,
      name: "2026/2027",
      startDate: "2026-09-01",
      endDate: "2027-07-31",
      status: "active",
    });
    term = await AcademicTerm.create({
      schoolId: school._id,
      sessionId: session._id,
      name: "First Term",
      startDate: "2026-09-01",
      endDate: "2026-12-18",
      status: "active",
    });
    schoolClass = await SchoolClass.create({
      schoolId: school._id,
      name: "Primary 1",
      arms: ["A"],
      capacity: 30,
    });
    subject = await Subject.create({
      schoolId: school._id,
      classId: schoolClass._id,
      name: "Maths",
      code: "MTH",
      description: "Numbers",
    });
    await Subject.create({
      schoolId: school._id,
      classId: schoolClass._id,
      name: "Inactive subject",
      status: "inactive",
    });
    const base = {
      schoolId: school._id,
      firstName: "Ada",
      lastName: "Student",
      admissionNumber: "ADM-1",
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
    student = await Student.create(base);
    peer = await Student.create({
      ...base,
      firstName: "Peer",
      admissionNumber: "ADM-2",
    });
    foreign = await Student.create({ ...base, schoolId: foreignSchool._id });
    await Staff.create({
      schoolId: school._id,
      employeeId: "T-1",
      fullName: "Assigned Teacher",
      email: "teacher@student.test",
      phone: "08012345678",
      employmentDate: "2020-01-01",
      department: "Primary",
      designation: "Teacher",
      employmentType: "full_time",
      category: "teaching",
      classIds: [schoolClass._id],
      subjectIds: [subject._id],
      createdBy: admin._id,
      updatedBy: admin._id,
    });
    await Attendance.create(
      ["present", "late", "absent", "excused"].map((status, i) => ({
        schoolId: school._id,
        kind: "student",
        personId: student._id,
        date: `2026-09-${10 + i}`,
        sessionId: session._id,
        classId: schoolClass._id,
        arm: "A",
        personName: "Ada Student",
        identifier: student.admissionNumber,
        status,
        createdBy: admin._id,
        updatedBy: admin._id,
        createdByName: admin.name,
        updatedByName: admin.name,
      })),
    );
    await Attendance.create({
      schoolId: school._id,
      kind: "student",
      personId: peer._id,
      date: "2026-09-10",
      sessionId: session._id,
      classId: schoolClass._id,
      arm: "A",
      personName: "Peer Student",
      identifier: peer.admissionNumber,
      status: "absent",
      createdBy: admin._id,
      updatedBy: admin._id,
      createdByName: admin.name,
      updatedByName: admin.name,
    });
    exam = await Examination.create({
      schoolId: school._id,
      name: "Published exam",
      sessionId: session._id,
      termId: term._id,
      classId: schoolClass._id,
      status: "published",
      publicationNumber: 1,
      subjects: [{ subjectId: subject._id, name: "Maths" }],
    });
    const snapshot = {
      school: { name: school.name },
      examinationName: "Published exam",
      sessionName: session.name,
      termName: term.name,
      className: schoolClass.name,
      studentName: "Ada Student",
      admissionNumber: student.admissionNumber,
      components: [
        { key: "ca", name: "CA", maxMarks: 40, weight: 40 },
        { key: "exam", name: "Exam", maxMarks: 60, weight: 60 },
      ],
      totalMarks: 100,
      subjects: [
        {
          subjectId: subject.id,
          subjectName: "Maths",
          scores: { ca: 30, exam: 50 },
          totalHundredths: 8000,
          grade: "A",
          remark: "Great",
          teacherComment: "Well done",
        },
      ],
      overallAverageHundredths: 8000,
      overallGrade: "A",
      overallRemark: "Great",
      position: 1,
      cohortCount: 2,
      subjectAverages: [{ private: "must not expose" }],
      attendance: {
        present: 1,
        absent: 1,
        late: 1,
        excused: 1,
        totalRecorded: 4,
        attendancePercentage: 66.67,
      },
    };
    card = await ReportCard.create({
      schoolId: school._id,
      studentId: student._id,
      examinationId: exam._id,
      publication: 1,
      snapshot,
      publishedBy: admin._id,
      publishedByName: admin.name,
    });
    peerCard = await ReportCard.create({
      schoolId: school._id,
      studentId: peer._id,
      examinationId: exam._id,
      publication: 1,
      snapshot: { ...snapshot, studentName: "Peer Student" },
      publishedBy: admin._id,
    });
    foreignCard = await ReportCard.create({
      schoolId: foreignSchool._id,
      studentId: foreign._id,
      examinationId: exam._id,
      publication: 1,
      snapshot,
      publishedBy: admin._id,
    });
    invoice = await Invoice.create({
      schoolId: school._id,
      studentId: student._id,
      sessionId: session._id,
      termId: term._id,
      classId: schoolClass._id,
      feeStructureId: new mongoose.Types.ObjectId(),
      reference: "INV-1",
      billedMinor: 10001,
      paidMinor: 3000,
      balanceMinor: 7001,
      createdBy: admin._id,
      createdByName: "Internal admin name",
    });
    const pbase = {
      schoolId: school._id,
      invoiceId: invoice._id,
      studentId: student._id,
      reference: "PAY-1",
      requestKey: "key1",
      fingerprint: "fp",
      amountMinor: 3000,
      balanceAfterMinor: 7001,
      paidOn: "2026-09-10",
      methodName: "Cash",
      studentName: "Ada Student",
      admissionNumber: student.admissionNumber,
      createdBy: admin._id,
      reversalReason: "Private internal note",
    };
    payment = await Payment.create(pbase);
    peerPayment = await Payment.create({
      ...pbase,
      studentId: peer._id,
      reference: "PAY-PEER",
      requestKey: "key2",
    });
    app = createApp(config);
    adminAgent = request.agent(app);
    portal = request.agent(app);
    assert.equal(
      (
        await write(adminAgent, "post", "/api/auth/school-login", {
          email: admin.email,
          password: "Admin-password-123!",
        })
      ).status,
      200,
    );
  },
  { timeout: 120000 },
);
after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});

test("administrators provision one hashed, linked, email-free student login and cannot provision foreign students", async () => {
  assert.equal((await account("create", foreign)).status, 404);
  const result = await account("create");
  assert.equal(result.status, 201);
  temp = result.body.temporaryPassword;
  assert.ok(temp.length >= 32);
  const user = await User.findById(result.body.account.id).select(
    "+passwordHash",
  );
  assert.equal(user.role, "student");
  assert.equal(String(user.studentId), student.id);
  assert.ok(await bcrypt.compare(temp, user.passwordHash));
  assert.equal((await account("create")).status, 409);
  const view = await adminAgent.get(
    `/api/school/students/${student.id}/portal-account`,
  );
  assert.equal(view.body.temporaryPassword, undefined);
  assert.equal(view.body.account.passwordHash, undefined);
  assert.equal(view.body.schoolId, school.id);
  assert.equal(
    await StudentPortalAudit.countDocuments({ action: "create" }),
    1,
  );
});

test("school-scoped admission login, HttpOnly cookie and mandatory first password change", async () => {
  assert.equal((await signin(portal, temp, foreign)).status, 401);
  const login = await signin(portal, temp);
  assert.equal(login.status, 200);
  assert.match(login.headers["set-cookie"][0], /HttpOnly/);
  assert.equal(login.body.user.email, undefined);
  assert.equal(
    (await portal.get("/api/student/dashboard")).body.code,
    "PASSWORD_CHANGE_REQUIRED",
  );
  assert.equal((await change(portal, "wrong-password")).status, 400);
  assert.equal((await change(portal, temp)).status, 200);
  assert.equal((await portal.get("/api/student/dashboard")).status, 200);
});

test("same admission number in another school authenticates only to its linked records", async () => {
  const user = await User.create({
    schoolId: foreignSchool._id,
    studentId: foreign._id,
    name: "Foreign student",
    email: `student-${foreign.id}@portal.invalid`,
    passwordHash: await bcrypt.hash("Foreign-password-123!", 4),
    role: "student",
  });
  const agent = request.agent(app);
  assert.equal(
    (await signin(agent, "Foreign-password-123!", foreign)).status,
    200,
  );
  assert.equal(
    (await agent.get("/api/student/context")).body.student._id,
    foreign.id,
  );
  assert.equal(
    (await agent.get(`/api/student/report-cards/${card.id}`)).status,
    404,
  );
  assert.equal(user.role, "student");
});

test("personal dashboard/profile use database records and omit private data", async () => {
  const dashboard = await portal.get("/api/student/dashboard");
  assert.equal(dashboard.body.subjects, 1);
  assert.equal(dashboard.body.publishedResults, 1);
  assert.equal(dashboard.body.attendance.totalRecorded, 4);
  assert.equal(dashboard.body.attendance.attendancePercentage, 66.67);
  assert.equal(dashboard.body.fees, undefined);
  const context = await portal.get("/api/student/context");
  assert.equal(context.body.student._id, student.id);
  for (const key of ["address", "dateOfBirth", "createdBy", "updatedBy"])
    assert.equal(context.body.student[key], undefined);
  assert.equal(
    (await portal.get("/api/student/context").query({ studentId: peer.id }))
      .status,
    400,
  );
  assert.equal(
    (await portal.get(`/api/student/students/${peer.id}`)).status,
    404,
  );
});

test("passport upload validates bytes and updates only the signed-in student", async () => {
  const bad = await write(portal, "put", "/api/student/passport", {
    contentType: "image/png",
    data: Buffer.from("invalid").toString("base64"),
  });
  assert.equal(bad.status, 400);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  header[9] = 6;
  const data = Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.from([0, 40, 80, 120, 255]))),
    chunk("IEND", Buffer.alloc(0)),
  ]).toString("base64");
  const result = await write(portal, "put", "/api/student/passport", {
    contentType: "image/png",
    data,
  });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(
    (await portal.get("/api/student/context")).body.student.passportUrl,
    result.body.passportUrl,
  );
  assert.equal((await Student.findById(peer._id)).passportUrl, "");
  assert.equal(
    (
      await write(portal, "put", "/api/student/passport", {
        contentType: "image/svg+xml",
        data,
      })
    ).status,
    400,
  );
});

test("notifications isolate source records, persist reads, renew changed records and enforce school/role access", async () => {
  await NotificationRead.init();
  const staff = await Staff.findOne({ schoolId: school._id });
  const notice = await Announcement.create({
    schoolId: school._id,
    createdBy: admin._id,
    updatedBy: admin._id,
    authorRole: "school_admin",
    authorName: admin.name,
    title: "Notification fixture",
    body: "Published school notice",
    scope: "school",
    recipientRoles: ["student", "parent", "teacher", "school_admin"],
    publishAt: new Date(Date.now() - 1000),
    status: "published",
  });
  const homework = await HomeworkAssignment.create({
    schoolId: school._id,
    staffId: staff._id,
    sessionId: session._id,
    termId: term._id,
    classId: schoolClass._id,
    subjectId: subject._id,
    arm: "A",
    title: "Notification homework",
    instructions: "Read chapter one",
    deadline: new Date(Date.now() + 86400000),
    maxScore: 10,
    status: "published",
    cohortIds: [student._id],
    createdBy: admin._id,
    updatedBy: admin._id,
  });
  const slot = await TimetableEntry.create({
    schoolId: school._id,
    sessionId: session._id,
    termId: term._id,
    classId: schoolClass._id,
    arm: "A",
    kind: "lesson",
    day: 1,
    period: "Notification lesson",
    startMinute: 480,
    endMinute: 520,
    subjectId: subject._id,
    staffId: staff._id,
    createdBy: admin._id,
    updatedBy: admin._id,
  });
  await School.updateOne(
    { _id: school._id },
    { $set: { studentFinanceEnabled: true } },
  );
  const feed = await portal.get("/api/notifications");
  assert.equal(feed.status, 200, JSON.stringify(feed.body));
  for (const kind of [
    "announcement",
    "payment",
    "result",
    "homework",
    "attendance",
    "timetable",
  ])
    assert(
      feed.body.records.some((r) => r.kind === kind),
      kind,
    );
  assert(!JSON.stringify(feed.body).includes("Private address"));
  assert(
    !feed.body.records.some(
      (r) =>
        r.path.includes(String(peerPayment._id)) ||
        r.path.includes(String(foreignCard._id)),
    ),
  );
  const event = feed.body.records.find((r) => r.title === notice.title);
  const detail = await portal.get("/api/notifications/" + event.key);
  assert.equal(detail.body.record.details.body, notice.body);
  assert(detail.body.record.path.includes("notification=" + event.key));
  assert.equal(
    (await write(portal, "post", "/api/notifications/read", { key: event.key }))
      .status,
    204,
  );
  assert(
    (await portal.get("/api/notifications")).body.records.find(
      (r) => r.key === event.key,
    ).read,
  );
  assert.equal(
    (
      await write(portal, "post", "/api/notifications/read", {
        key: "f".repeat(64),
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await write(portal, "post", "/api/notifications/read", {
        key: event.key,
        userId: admin.id,
      })
    ).status,
    400,
  );
  const another = request.agent(app);
  await signin(another, "Student-password-123!");
  assert(
    (await another.get("/api/notifications")).body.records.find(
      (r) => r.key === event.key,
    ).read,
  );
  await write(portal, "post", "/api/notifications/read", {
    before: new Date().toISOString(),
  });
  assert.equal((await portal.get("/api/notifications")).body.unread, 0);
  await Announcement.updateOne(
    { _id: notice._id },
    { $inc: { revision: 1 }, $set: { title: "Updated notification fixture" } },
  );
  assert(
    (await portal.get("/api/notifications")).body.records.some(
      (r) => r.title === "Updated notification fixture" && !r.read,
    ),
  );
  const otherApp = createApp(config),
    foreignUser = await User.create({
      name: "Other admin",
      email: "notification-other@test.local",
      role: "school_admin",
      schoolId: foreignSchool._id,
      passwordHash: await bcrypt.hash("Notification-password-123!", 4),
    });
  const foreignClient = request.agent(otherApp);
  await write(foreignClient, "post", "/api/auth/school-login", {
    email: foreignUser.email,
    password: "Notification-password-123!",
  });
  assert.equal(
    (await foreignClient.get("/api/notifications/" + event.key)).status,
    404,
  );
  assert.equal(
    (
      await write(foreignClient, "post", "/api/notifications/read", {
        key: event.key,
      })
    ).status,
    404,
  );
  const hash = await bcrypt.hash("Notification-password-123!", 4);
  const teacherUser = await User.create({
    name: staff.fullName,
    email: "notification-teacher@test.local",
    role: "teacher",
    schoolId: school._id,
    staffId: staff._id,
    passwordHash: hash,
  });
  const cookieFor = (user) =>
    "dev_bigi_session=" +
    jwt.sign({ version: 0 }, config.JWT_SECRET, {
      subject: user.id,
      issuer: "dev-bigi",
      audience: "dev-bigi-web",
    });
  const teacherFeed = await request(app)
    .get("/api/notifications")
    .set("Cookie", cookieFor(teacherUser));
  assert.equal(teacherFeed.status, 200, JSON.stringify(teacherFeed.body));
  assert(teacherFeed.body.records.some((r) => r.kind === "homework"));
  assert(
    !teacherFeed.body.records.some((r) =>
      ["payment", "attendance"].includes(r.kind),
    ),
  );
  const teacherHomeworkEvent = teacherFeed.body.records.find(
    (r) => r.kind === "homework",
  );
  await Staff.updateOne({ _id: staff._id }, { $set: { subjectIds: [] } });
  assert.equal(
    (
      await request(app)
        .get("/api/notifications/" + teacherHomeworkEvent.key)
        .set("Cookie", cookieFor(teacherUser))
    ).status,
    404,
  );
  await Staff.updateOne(
    { _id: staff._id },
    { $set: { subjectIds: [subject._id] } },
  );
  const guardianRecord = await Guardian.create({
    schoolId: school._id,
    fullName: "Notification Parent",
    primaryPhone: "08012345678",
    address: "Parent private address",
    createdBy: admin._id,
    updatedBy: admin._id,
  });
  const parentUser = await User.create({
    name: "Notification Parent",
    email: "notification-parent@test.local",
    role: "parent",
    schoolId: school._id,
    guardianId: guardianRecord._id,
    passwordHash: hash,
  });
  const link = await StudentGuardian.create({
    schoolId: school._id,
    studentId: student._id,
    guardianId: guardianRecord._id,
    relationship: "guardian",
    portalVerified: true,
    createdBy: admin._id,
    updatedBy: admin._id,
  });
  const unverified = await StudentGuardian.create({
    schoolId: school._id,
    studentId: peer._id,
    guardianId: guardianRecord._id,
    relationship: "guardian",
    portalVerified: false,
    createdBy: admin._id,
    updatedBy: admin._id,
  });
  const parentFeed = await request(app)
    .get("/api/notifications")
    .set("Cookie", cookieFor(parentUser));
  assert.equal(parentFeed.status, 200, JSON.stringify(parentFeed.body));
  assert(
    parentFeed.body.records.some((r) =>
      r.path.includes("/children/" + student._id),
    ),
  );
  assert(
    !parentFeed.body.records.some((r) =>
      r.path.includes("/children/" + peer._id),
    ),
  );
  const childEvent = parentFeed.body.records[0];
  await StudentGuardian.updateOne(
    { _id: link._id },
    { $set: { portalVerified: false } },
  );
  assert.equal(
    (
      await request(app)
        .get("/api/notifications/" + childEvent.key)
        .set("Cookie", cookieFor(parentUser))
    ).status,
    404,
  );
  assert.equal(
    (
      await request(app)
        .get("/api/notifications")
        .set("Cookie", cookieFor(parentUser))
    ).body.total,
    0,
  );
  await Promise.all([
    User.deleteMany({ _id: { $in: [teacherUser._id, parentUser._id] } }),
    Guardian.deleteOne({ _id: guardianRecord._id }),
    StudentGuardian.deleteMany({ _id: { $in: [link._id, unverified._id] } }),
  ]);
  const adminFeed = await adminAgent.get("/api/notifications");
  assert(adminFeed.body.records.some((r) => r.kind === "payment"));
  assert(!adminFeed.body.records.some((r) => r.kind === "homework"));
  await School.updateOne(
    { _id: school._id },
    { $set: { studentFinanceEnabled: false } },
  );
  assert(
    !(await portal.get("/api/notifications")).body.records.some(
      (r) => r.kind === "payment",
    ),
  );
  await Promise.all([
    Announcement.deleteOne({ _id: notice._id }),
    HomeworkAssignment.deleteOne({ _id: homework._id }),
    TimetableEntry.deleteOne({ _id: slot._id }),
  ]);
});

test("subjects reflect active configuration and explicitly related teacher names only", async () => {
  const response = await portal.get("/api/student/subjects");
  assert.equal(response.body.records.length, 1);
  assert.equal(response.body.records[0].code, "MTH");
  assert.deepEqual(response.body.records[0].teachers, ["Assigned Teacher"]);
  await Subject.updateOne({ _id: subject._id }, { status: "inactive" });
  assert.equal(
    (await portal.get("/api/student/subjects")).body.records.length,
    0,
  );
  await Subject.updateOne({ _id: subject._id }, { status: "active" });
});

test("attendance is personal, paginated, term/session filtered and monthly summaries retain calculation rules", async () => {
  const response = await portal
    .get("/api/student/attendance")
    .query({ sessionId: session.id, termId: term.id, limit: 1 });
  assert.equal(response.status, 200);
  assert.equal(response.body.total, 4);
  assert.equal(response.body.records.length, 1);
  assert.equal(response.body.summary.excused, 1);
  assert.equal(response.body.summary.absent, 1);
  assert.equal(response.body.monthly[0].attendancePercentage, 66.67);
  assert.equal(response.body.records[0].personName, undefined);
  assert.equal(
    (await portal.get("/api/student/attendance").query({ personId: peer.id }))
      .status,
    400,
  );
  assert.equal(
    (
      await portal
        .get("/api/student/attendance")
        .query({ termId: new mongoose.Types.ObjectId().toString() })
    ).status,
    404,
  );
  assert.equal(
    (await write(portal, "put", "/api/student/attendance", {})).status,
    404,
  );
});

test("report cards use own published snapshot scores, comments and historic grades", async () => {
  const list = await portal
    .get("/api/student/report-cards")
    .query({ sessionId: session.id, termId: term.id });
  assert.equal(list.body.total, 1);
  assert.equal(list.body.records[0]._id, card.id);
  const response = await portal.get(`/api/student/report-cards/${card.id}`);
  assert.equal(response.status, 200);
  assert.equal(response.body.card.snapshot.subjects[0].scores.ca, 30);
  assert.equal(
    response.body.card.snapshot.subjects[0].teacherComment,
    "Well done",
  );
  assert.equal(response.body.card.snapshot.subjectAverages, undefined);
  assert.equal(
    (await portal.get(`/api/student/report-cards/${peerCard.id}`)).status,
    404,
  );
  assert.equal(
    (await portal.get(`/api/student/report-cards/${foreignCard.id}`)).status,
    404,
  );
  assert.equal(
    (
      await portal
        .get(`/api/student/report-cards/${card.id}`)
        .query({ studentId: peer.id })
    ).status,
    400,
  );
});

test("draft, submitted, approved, withdrawn and superseded report cards cannot be read directly", async () => {
  for (const status of ["draft", "submitted", "approved"]) {
    await Examination.updateOne({ _id: exam._id }, { status });
    assert.equal((await portal.get("/api/student/report-cards")).body.total, 0);
    assert.equal(
      (await portal.get(`/api/student/report-cards/${card.id}`)).status,
      404,
    );
    assert.equal(
      (await portal.get("/api/student/dashboard")).body.publishedResults,
      0,
    );
  }
  await Examination.updateOne(
    { _id: exam._id },
    { status: "published", publicationNumber: 2 },
  );
  assert.equal(
    (await portal.get(`/api/student/report-cards/${card.id}`)).status,
    404,
  );
  await Examination.updateOne({ _id: exam._id }, { publicationNumber: 1 });
});

test("finance defaults off, administrator enables it, students see only exact own totals and safe payments", async () => {
  assert.equal((await portal.get("/api/student/fees")).status, 403);
  assert.equal(
    (await portal.get(`/api/student/fees/receipts/${payment.id}`)).status,
    403,
  );
  assert.equal(
    (
      await write(portal, "put", "/api/school/student-portal-settings", {
        enabled: true,
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await write(adminAgent, "put", "/api/school/student-portal-settings", {
        enabled: true,
      })
    ).status,
    200,
  );
  const response = await portal.get("/api/student/fees");
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.summary, {
    billedMinor: 10001,
    paidMinor: 3000,
    balanceMinor: 7001,
  });
  assert.equal(response.body.payments.length, 1);
  assert.equal(response.body.payments[0].reversalReason, undefined);
  assert.equal(response.body.records[0].createdByName, undefined);
  assert.equal(
    (await portal.get("/api/student/dashboard")).body.fees.balanceMinor,
    7001,
  );
  assert.equal(
    (await portal.get(`/api/student/fees/receipts/${payment.id}`)).status,
    200,
  );
  assert.equal(
    (await portal.get(`/api/student/fees/receipts/${peerPayment.id}`)).status,
    404,
  );
  assert.equal(
    (await portal.get("/api/student/fees").query({ studentId: peer.id }))
      .status,
    400,
  );
  await Payment.updateOne({ _id: payment._id }, { status: "reversed" });
  assert.equal(
    (await portal.get(`/api/student/fees/receipts/${payment.id}`)).status,
    404,
  );
  await write(adminAgent, "put", "/api/school/student-portal-settings", {
    enabled: false,
  });
  assert.equal((await portal.get("/api/student/fees")).status, 403);
});

test("student cannot reach administrator/teacher modules or mutate official records and origin checks remain", async () => {
  for (const path of [
    "/api/schools",
    "/api/school/students",
    "/api/teacher/dashboard",
    "/api/school/examinations",
    "/api/school/finance/reports",
  ])
    assert.equal((await portal.get(path)).status, 403);
  assert.equal(
    (
      await write(portal, "put", `/api/school/students/${student.id}`, {
        role: "school_admin",
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await write(
        portal,
        "post",
        `/api/school/students/${student.id}/portal-account`,
        { action: "reset" },
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await portal.post("/api/auth/change-password").send({
        currentPassword: "Student-password-123!",
        newPassword: "Other-password-123!",
      })
    ).status,
    403,
  );
  assert.equal((await adminAgent.get("/api/student/context")).status, 403);
  assert.equal((await request(app).get("/api/student/context")).status, 401);
});

test("administrator reset revokes sessions, returns one-time password and enforces password change", async () => {
  const old = request.agent(app);
  await signin(old, "Student-password-123!");
  const result = await account("reset");
  assert.equal(result.status, 200);
  temp = result.body.temporaryPassword;
  assert.equal((await old.get("/api/student/context")).status, 401);
  assert.equal((await signin(portal, "Student-password-123!")).status, 401);
  assert.equal((await signin(portal, temp)).status, 200);
  assert.equal(
    (await portal.get("/api/student/context")).body.code,
    "PASSWORD_CHANGE_REQUIRED",
  );
  assert.equal((await change(portal, temp)).status, 200);
  assert.equal(await StudentPortalAudit.countDocuments({ action: "reset" }), 1);
});

test("account deactivation and reactivation never restore an old session", async () => {
  const old = request.agent(app);
  await signin(old, "Student-password-123!");
  assert.equal((await account("deactivate")).status, 200);
  assert.equal((await old.get("/api/student/context")).status, 401);
  assert.equal((await signin(portal, "Student-password-123!")).status, 401);
  assert.equal((await account("activate")).status, 200);
  assert.equal((await old.get("/api/student/context")).status, 401);
  assert.equal((await signin(portal, "Student-password-123!")).status, 200);
});

test("inactive and archived enrolments revoke sessions and block login and account activation", async () => {
  app = createApp(config);
  portal = request.agent(app);
  assert.equal((await signin(portal, "Student-password-123!")).status, 200);
  for (const status of ["inactive", "archived"]) {
    assert.equal(
      (
        await write(
          adminAgent,
          "patch",
          `/api/school/students/${student.id}/status`,
          { status },
        )
      ).status,
      200,
    );
    assert.equal((await portal.get("/api/student/context")).status, 401);
    assert.equal((await signin(portal, "Student-password-123!")).status, 403);
    assert.equal((await account("activate")).status, 400);
    await Student.updateOne({ _id: student._id }, { status: "active" });
    assert.equal((await portal.get("/api/student/context")).status, 401);
    await signin(portal, "Student-password-123!");
  }
});

test("suspended schools block active sessions and student login", async () => {
  await School.updateOne({ _id: school._id }, { status: "suspended" });
  assert.equal((await portal.get("/api/student/context")).status, 403);
  assert.equal((await signin(portal, "Student-password-123!")).status, 403);
  await School.updateOne({ _id: school._id }, { status: "active" });
});

test("concurrent duplicate provisioning is atomic and another student receives only their own snapshot", async () => {
  const outcomes = await Promise.all([
    account("create", peer),
    account("create", peer),
  ]);
  assert.deepEqual(outcomes.map((r) => r.status).sort(), [201, 409]);
  const credentials = outcomes.find((r) => r.status === 201).body;
  const agent = request.agent(createApp(config));
  assert.equal(
    (await signin(agent, credentials.temporaryPassword, peer)).status,
    200,
  );
  assert.equal(
    (await change(agent, credentials.temporaryPassword)).status,
    200,
  );
  const cards = await agent.get("/api/student/report-cards");
  assert.equal(cards.body.total, 1);
  assert.equal(cards.body.records[0]._id, peerCard.id);
  assert.equal(
    (await agent.get("/api/student/report-cards/" + card.id)).status,
    404,
  );
});

test("student login remains rate limited and rejects field injection", async () => {
  const local = request.agent(createApp(config));
  for (let i = 0; i < 10; i++)
    assert.equal(
      (
        await write(local, "post", "/api/auth/student-login", {
          schoolId: school.id,
          admissionNumber: student.admissionNumber,
          password: "wrong",
          role: "school_admin",
        })
      ).status,
      400,
    );
  assert.equal((await signin(local, "Student-password-123!")).status, 429);
});

let guardian,
  foreignGuardian,
  parentAgent,
  parentTemp,
  otherTerm,
  settledPayment;
const parentPassword = "Parent-private-password-2026!";
const parentBase = (person) => `/api/parent/children/${person.id}`;
const manageParent = (body) =>
  write(
    adminAgent,
    "post",
    `/api/school/guardians/${guardian.id}/portal-account`,
    body,
  );
const verify = (person, verified = true) =>
  write(
    adminAgent,
    "put",
    `/api/school/guardians/${guardian.id}/portal-links/${person.id}`,
    {
      verified,
      reason: "School checked identity and child authority in person",
    },
  );
const policy = (person, enabled = true, exempt = false, period = term) =>
  write(
    adminAgent,
    "put",
    `/api/school/students/${person.id}/fee-clearance/${period.id}`,
    { enabled, exempt, reason: "Approved term clearance policy" },
  );
const parentSignin = (agent = parentAgent, password = parentPassword) =>
  write(agent, "post", "/api/auth/parent-login", {
    email: "parent@portal.test",
    password,
    schoolId: school.id,
  });

test("parent accounts are admin-managed, unique, private and require first password change", async () => {
  app = createApp(config);
  adminAgent = request.agent(app);
  parentAgent = request.agent(app);
  await Payment.updateOne({ _id: payment._id }, { status: "posted" });
  assert.equal(
    (
      await write(adminAgent, "post", "/api/auth/school-login", {
        email: admin.email,
        password: "Admin-password-123!",
      })
    ).status,
    200,
  );
  [guardian, foreignGuardian] = await Guardian.create(
    [school, foreignSchool].map((s) => ({
      schoolId: s._id,
      fullName: "Verified Parent",
      primaryPhone: "08012345678",
      address: "Private home",
      createdBy: admin._id,
      updatedBy: admin._id,
    })),
  );
  assert.equal(
    (
      await write(
        request(app),
        "post",
        `/api/school/guardians/${guardian.id}/portal-account`,
        { action: "create" },
      )
    ).status,
    401,
  );
  assert.equal(
    (
      await write(
        adminAgent,
        "post",
        `/api/school/guardians/${foreignGuardian.id}/portal-account`,
        { action: "create", email: "foreign@portal.test", reason: "Verified" },
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await manageParent({
        action: "create",
        email: "parent@portal.test",
        reason: "Checked guardian",
        role: "school_admin",
      })
    ).status,
    400,
  );
  const result = await manageParent({
    action: "create",
    email: "parent@portal.test",
    reason: "Checked guardian identity",
  });
  assert.equal(result.status, 201, JSON.stringify(result.body));
  parentTemp = result.body.temporaryPassword;
  const stored = await User.findOne({ guardianId: guardian._id }).select(
    "+passwordHash",
  );
  assert.equal(stored.role, "parent");
  assert.notEqual(stored.passwordHash, parentTemp);
  assert(await bcrypt.compare(parentTemp, stored.passwordHash));
  assert.equal(
    (
      await manageParent({
        action: "create",
        email: "duplicate@portal.test",
        reason: "Duplicate attempt",
      })
    ).status,
    409,
  );
  assert.equal((await parentSignin(parentAgent, parentTemp)).status, 200);
  assert.equal(
    (await parentAgent.get("/api/parent/children")).body.code,
    "PASSWORD_CHANGE_REQUIRED",
  );
  assert.equal(
    (await change(parentAgent, parentTemp, parentPassword)).status,
    200,
  );
  const details = await adminAgent.get(
    `/api/school/guardians/${guardian.id}/portal-account`,
  );
  assert(!JSON.stringify(details.body).includes(parentTemp));
  assert(!JSON.stringify(details.body).includes("passwordHash"));
});

test("guardian contact relationships grant no access until each child is separately verified", async () => {
  for (const person of [student, peer])
    await StudentGuardian.create({
      schoolId: school._id,
      guardianId: guardian._id,
      studentId: person._id,
      relationship: "guardian",
      createdBy: admin._id,
      updatedBy: admin._id,
    });
  assert.deepEqual(
    (await parentAgent.get("/api/parent/children")).body.children,
    [],
  );
  assert.equal(
    (await parentAgent.get(parentBase(student) + "/profile")).status,
    404,
  );
  assert.equal((await verify(foreign)).status, 404);
  assert.equal((await verify(student)).status, 200);
  assert.equal(
    (await parentAgent.get("/api/parent/children")).body.children.length,
    1,
  );
  assert.equal(
    (await parentAgent.get(parentBase(peer) + "/profile")).status,
    404,
  );
  assert.equal((await verify(peer)).status, 200);
  const children = await parentAgent.get("/api/parent/children");
  assert.equal(children.body.children.length, 2);
  assert(!JSON.stringify(children.body).includes("Private home"));
});

test("parent child endpoints isolate siblings and tenants and preserve all existing roles", async () => {
  for (const suffix of [
    "profile",
    "dashboard",
    "attendance",
    "fees",
    "report-cards",
  ]) {
    assert.equal(
      (await parentAgent.get(parentBase(student) + "/" + suffix)).status,
      200,
      suffix,
    );
    assert.equal(
      (await parentAgent.get(parentBase(foreign) + "/" + suffix)).status,
      404,
    );
    assert.equal(
      (await request(app).get(parentBase(student) + "/" + suffix)).status,
      401,
    );
    assert.equal(
      (await adminAgent.get(parentBase(student) + "/" + suffix)).status,
      403,
    );
  }
  assert.equal(
    (
      await parentAgent.get(
        parentBase(student) + "/report-cards/" + peerCard.id,
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await parentAgent.get(
        parentBase(student) + "/report-cards/" + foreignCard.id,
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await parentAgent.get(
        parentBase(student) + "/fees/receipts/" + peerPayment.id,
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await parentAgent.get(
        parentBase(student) + "/fees/receipts/" + payment.id,
      )
    ).status,
    200,
  );
  const receipt = await parentAgent.get(
    parentBase(student) + "/fees/receipts/" + payment.id,
  );
  assert(!JSON.stringify(receipt.body).includes("Private internal note"));
  assert(!JSON.stringify(receipt.body).includes("Internal admin name"));
  for (const path of [
    "/api/student/context",
    "/api/school/dashboard",
    "/api/teacher/dashboard",
    "/api/schools",
    "/api/school/finance/payments",
  ])
    assert.equal((await parentAgent.get(path)).status, 403, path);
  assert.equal(
    (await write(parentAgent, "post", "/api/school/finance/payments", {}))
      .status,
    403,
  );
  assert.equal(
    (
      await write(
        parentAgent,
        "put",
        `/api/school/students/${student.id}/fee-clearance/${term.id}`,
        { enabled: false, exempt: true, reason: "Bypass" },
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await parentAgent
        .put(`/api/school/guardians/${guardian.id}/portal-links/${foreign.id}`)
        .send({ verified: true, reason: "Bypass" })
    ).status,
    403,
  );
  assert.equal(
    (
      await parentAgent.get(
        parentBase(student) + "/report-cards?studentId=" + peer.id,
      )
    ).status,
    400,
  );
  const cards = await parentAgent.get(
    parentBase(student) + "/report-cards/" + card.id,
  );
  assert.equal(cards.status, 200);
  assert(!JSON.stringify(cards.body).includes("must not expose"));
});

test("fee clearance hides every score/grade surface in parent and student portals, independently for each sibling and term", async () => {
  assert.equal(
    (
      await write(adminAgent, "put", "/api/school/student-portal-settings", {
        enabled: true,
      })
    ).status,
    200,
  );
  portal = request.agent(app);
  assert.equal((await signin(portal, "Student-password-123!")).status, 200);
  assert.equal((await policy(student)).status, 200);
  assert.equal(
    (await parentAgent.get(parentBase(student) + "/report-cards/" + card.id))
      .status,
    403,
  );
  assert.equal(
    (await portal.get("/api/student/report-cards/" + card.id)).body.code,
    "FEE_CLEARANCE_REQUIRED",
  );
  for (const [agent, base] of [
    [parentAgent, parentBase(student)],
    [portal, "/api/student"],
  ]) {
    const list = await agent.get(base + "/report-cards"),
      recent = await agent.get(base + "/dashboard");
    assert.equal(list.body.records[0].clearance.allowed, false);
    assert.equal(list.body.records[0].grade, undefined);
    assert.equal(list.body.records[0].averageHundredths, undefined);
    assert.equal(recent.body.recent[0].grade, undefined);
    assert.equal(recent.body.recent[0].averageHundredths, undefined);
    assert.equal((await agent.get(base + "/attendance")).status, 200);
    assert.equal((await agent.get(base + "/fees")).status, 200);
    assert.equal(
      (await agent.get(base + "/fees/receipts/" + payment.id)).status,
      200,
    );
  }
  assert.equal(
    (await parentAgent.get(parentBase(peer) + "/report-cards/" + peerCard.id))
      .status,
    200,
  );
  await Invoice.create({
    ...invoice.toObject(),
    _id: new mongoose.Types.ObjectId(),
    studentId: peer._id,
    reference: "INV-SIBLING",
    paidMinor: 0,
    balanceMinor: invoice.billedMinor,
  });
  assert.equal((await policy(peer)).status, 200);
  otherTerm = await AcademicTerm.create({
    schoolId: school._id,
    sessionId: session._id,
    name: "Second Term",
    startDate: "2027-01-05",
    endDate: "2027-04-01",
  });
  const secondExam = await Examination.create({
    schoolId: school._id,
    name: "Second result",
    sessionId: session._id,
    termId: otherTerm._id,
    classId: schoolClass._id,
    status: "published",
    publicationNumber: 1,
  });
  const secondCard = await ReportCard.create({
    schoolId: school._id,
    studentId: student._id,
    examinationId: secondExam._id,
    publication: 1,
    snapshot: { ...card.snapshot, examinationName: "Second result" },
    publishedBy: admin._id,
  });
  assert.equal(
    (
      await parentAgent.get(
        parentBase(student) + "/report-cards/" + secondCard.id,
      )
    ).status,
    200,
  );
  assert.equal((await policy(student, true, false, otherTerm)).status, 200);
  assert.equal(
    (
      await parentAgent.get(
        parentBase(student) + "/report-cards/" + secondCard.id,
      )
    ).status,
    403,
  );
  const state = await adminAgent.get(
    `/api/school/students/${student.id}/fee-clearance/${otherTerm.id}`,
  );
  assert.equal(state.body.clearance.status, "awaiting_invoice");
});

test("real payments unlock only the paid child's term and reversals relock both portals", async () => {
  const partial = await write(
    adminAgent,
    "post",
    "/api/school/finance/payments",
    {
      invoiceId: invoice.id,
      amount: "20.00",
      methodId: "cash",
      paidOn: "2026-09-15",
      requestKey: "parent-clearance-partial",
    },
  );
  assert.equal(partial.status, 201, JSON.stringify(partial.body));
  assert.equal(
    (await parentAgent.get(parentBase(student) + "/report-cards/" + card.id))
      .status,
    403,
  );
  const paid = await write(adminAgent, "post", "/api/school/finance/payments", {
    invoiceId: invoice.id,
    amount: "50.01",
    methodId: "cash",
    paidOn: "2026-09-16",
    requestKey: "parent-clearance-final",
  });
  assert.equal(paid.status, 201, JSON.stringify(paid.body));
  settledPayment = paid.body.record;
  assert.equal(
    (await parentAgent.get(parentBase(peer) + "/report-cards/" + peerCard.id))
      .status,
    403,
  );
  assert.equal(
    (await parentAgent.get(parentBase(student) + "/report-cards/" + card.id))
      .status,
    200,
  );
  assert.equal(
    (await portal.get("/api/student/report-cards/" + card.id)).status,
    200,
  );
  const results = await parentAgent.get(parentBase(student) + "/report-cards");
  assert.equal(
    results.body.records.find((c) => c._id === card.id).clearance.status,
    "cleared",
  );
  assert.equal(
    results.body.records.find((c) => c.examinationName === "Second result")
      .clearance.allowed,
    false,
  );
  assert.equal(
    (
      await write(
        adminAgent,
        "post",
        `/api/school/finance/payments/${settledPayment._id}/reverse`,
        { reason: "Returned payment relocks results" },
      )
    ).status,
    200,
  );
  assert.equal(
    (await parentAgent.get(parentBase(student) + "/report-cards/" + card.id))
      .status,
    403,
  );
  assert.equal(
    (await portal.get("/api/student/report-cards/" + card.id)).status,
    403,
  );
  assert.equal(
    (
      await parentAgent.get(
        parentBase(student) + "/fees/receipts/" + settledPayment._id,
      )
    ).status,
    404,
  );
});

test("exemptions and revocations are audited and cannot spill into another child, term or school", async () => {
  assert.equal((await policy(student, true, true)).status, 200);
  assert.equal(
    (await parentAgent.get(parentBase(student) + "/report-cards/" + card.id))
      .status,
    200,
  );
  assert.equal(
    (await portal.get("/api/student/report-cards/" + card.id)).status,
    200,
  );
  const other = await adminAgent.get(
    `/api/school/students/${student.id}/fee-clearance/${otherTerm.id}`,
  );
  assert.equal(other.body.clearance.allowed, false);
  assert.equal((await policy(foreign, true, true)).status, 404);
  assert.equal(
    (
      await write(
        adminAgent,
        "put",
        `/api/school/students/${student.id}/fee-clearance/${term.id}`,
        { enabled: true, exempt: true, reason: "" },
      )
    ).status,
    400,
  );
  const audit = await ParentPortalAudit.findOne({
    studentId: student._id,
    termId: term._id,
    "details.after.exempt": true,
  });
  assert(audit);
  assert.equal(String(audit.actorId), admin.id);
  assert(audit.reason);
  assert.equal((await policy(student, true, false)).status, 200);
  assert.equal(
    (await parentAgent.get(parentBase(student) + "/report-cards/" + card.id))
      .status,
    403,
  );
  assert.equal((await policy(student, false, false)).status, 200);
  assert.equal(
    (await portal.get("/api/student/report-cards/" + card.id)).status,
    200,
  );
});

test("unpublished and superseded parent cards remain inaccessible regardless of exemption", async () => {
  for (const status of ["draft", "submitted", "approved", "reopened"]) {
    await Examination.collection.updateOne(
      { _id: exam._id },
      { $set: { status } },
    );
    assert.equal(
      (await parentAgent.get(parentBase(student) + "/report-cards/" + card.id))
        .status,
      404,
    );
    const list = await parentAgent.get(parentBase(student) + "/report-cards");
    assert(!list.body.records.some((c) => c._id === card.id));
  }
  await Examination.updateOne(
    { _id: exam._id },
    { $set: { status: "published", publicationNumber: 2 } },
  );
  assert.equal(
    (await parentAgent.get(parentBase(student) + "/report-cards/" + card.id))
      .status,
    404,
  );
  await Examination.updateOne(
    { _id: exam._id },
    { $set: { publicationNumber: 1 } },
  );
});

test("revoking and removing child links blocks direct URLs immediately and relinking requires fresh verification", async () => {
  assert.equal((await verify(student, false)).status, 200);
  assert.equal(
    (await parentAgent.get(parentBase(student) + "/profile")).status,
    404,
  );
  assert.equal(
    (await parentAgent.get(parentBase(peer) + "/profile")).status,
    200,
  );
  assert.equal((await verify(student)).status, 200);
  assert.equal(
    (
      await write(
        adminAgent,
        "delete",
        `/api/school/guardians/${guardian.id}/students/${student.id}`,
        {},
      )
    ).status,
    204,
  );
  assert.equal(
    (await parentAgent.get(parentBase(student) + "/report-cards/" + card.id))
      .status,
    404,
  );
  assert.equal(
    (
      await write(
        adminAgent,
        "post",
        `/api/school/guardians/${guardian.id}/students/${student.id}`,
        { relationship: "guardian" },
      )
    ).status,
    201,
  );
  assert.equal(
    (await parentAgent.get(parentBase(student) + "/profile")).status,
    404,
  );
  assert.equal((await verify(student)).status, 200);
  await Student.updateOne(
    { _id: student._id },
    { $set: { status: "inactive" } },
  );
  assert.equal(
    (await parentAgent.get(parentBase(student) + "/profile")).status,
    404,
  );
  await Student.updateOne({ _id: student._id }, { $set: { status: "active" } });
});

test("parent reset/status, guardian status and school suspension enforce revocation and login restrictions", async () => {
  const old = request.agent(app);
  assert.equal((await parentSignin(old)).status, 200);
  assert.equal(
    (await manageParent({ action: "deactivate", reason: "Disable account" }))
      .status,
    200,
  );
  assert.equal((await old.get("/api/parent/children")).status, 401);
  assert.equal(
    (await manageParent({ action: "activate", reason: "Reactivate account" }))
      .status,
    200,
  );
  assert.equal((await old.get("/api/parent/children")).status, 401);
  assert.equal((await parentSignin()).status, 200);
  const reset = await manageParent({
    action: "reset",
    reason: "Identity checked for reset",
  });
  assert.equal(reset.status, 200);
  assert.equal((await parentAgent.get("/api/parent/children")).status, 401);
  assert.equal(
    (await parentSignin(parentAgent, reset.body.temporaryPassword)).status,
    200,
  );
  assert.equal(
    (await change(parentAgent, reset.body.temporaryPassword, parentPassword))
      .status,
    200,
  );
  for (const status of ["inactive", "active"])
    assert.equal(
      (
        await write(
          adminAgent,
          "patch",
          `/api/school/guardians/${guardian.id}/status`,
          { status },
        )
      ).status,
      200,
    );
  assert.equal((await parentAgent.get("/api/parent/children")).status, 401);
  assert.equal((await parentSignin()).status, 200);
  await School.updateOne(
    { _id: school._id },
    { $set: { status: "suspended" } },
  );
  assert.equal((await parentAgent.get("/api/parent/children")).status, 403);
  assert.equal((await parentSignin()).status, 403);
  await School.updateOne({ _id: school._id }, { $set: { status: "active" } });
});

test("parent login rejects role injection, wrong school, and repeated credential attempts", async () => {
  const fresh = request.agent(createApp(config));
  assert.equal(
    (
      await write(fresh, "post", "/api/auth/parent-login", {
        email: "parent@portal.test",
        password: parentPassword,
        schoolId: foreignSchool.id,
      })
    ).status,
    401,
  );
  for (let i = 0; i < 9; i++)
    assert.equal(
      (
        await write(fresh, "post", "/api/auth/parent-login", {
          email: "parent@portal.test",
          password: parentPassword,
          role: "school_admin",
        })
      ).status,
      400,
    );
  assert.equal((await parentSignin(fresh)).status, 429);
});

if (process.env.PARENT_PORTAL_BROWSER === "1")
  test(
    "mobile parent selection, locked URLs, payment unlocking and report PDF work in a real browser",
    { timeout: 90000 },
    async () => {
      const { verifyParentPortalUI } =
        await import("../../scripts/verify-parent-portal-ui.js");
      await FeeClearance.updateOne(
        { schoolId: school._id, studentId: student._id, termId: term._id },
        { enabled: true, exempt: false },
      );
      await FeeClearance.updateOne(
        { schoolId: school._id, studentId: peer._id, termId: term._id },
        { enabled: false, exempt: false },
      );
      const result = await verifyParentPortalUI({
        config,
        email: "parent@portal.test",
        password: parentPassword,
        student,
        peer,
        card,
        peerCard,
        unlock: async () => {
          const current = await Invoice.findById(invoice._id);
          const paid = await write(
            adminAgent,
            "post",
            "/api/school/finance/payments",
            {
              invoiceId: invoice.id,
              amount: (current.balanceMinor / 100).toFixed(2),
              methodId: "cash",
              paidOn: "2026-09-17",
              requestKey: "parent-browser-final-payment",
            },
          );
          assert.equal(paid.status, 201, JSON.stringify(paid.body));
        },
      });
      assert.equal(result.checks, 9);
      console.log(`Parent browser evidence: ${result.evidence}`);
    },
  );
