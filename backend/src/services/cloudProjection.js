import mongoose from "mongoose";
import { fail } from "./schoolConfiguration.js";
import { MAX_SNAPSHOT } from "./cloudProtocol.js";
import { validateStoredHomeworkFile } from "./homework.js";
import { decodeLogo } from "./branding.js";
import { z } from "zod";
// Explicit portal-only projection. Administrative credentials, medical records,
// admission files, audit archives and backup ownership/secrets never leave LAN.
export const cloudFields = {
  School:
    "schoolCode name city country address phone email logoUrl schoolType status studentFinanceEnabled portalLicense",
  User: "name email phone role schoolId studentId guardianId staffId isActive mustChangePassword sessionVersion passwordHash",
  Student:
    "schoolId firstName middleName lastName admissionNumber classId arm sessionId admissionDate status",
  Guardian: "schoolId fullName status",
  StudentGuardian:
    "schoolId guardianId studentId isActive portalVerified relationship",
  AcademicSession: "schoolId name startDate endDate status",
  AcademicTerm: "schoolId sessionId name startDate endDate status",
  SchoolClass: "schoolId name arms inactiveArms status",
  Subject: "schoolId classId name code description status",
  Staff: "schoolId fullName category status assignmentMode classIds subjectIds",
  TeacherAssignment:
    "schoolId staffId classId subjectId arm sessionId termId kind status",
  Attendance:
    "schoolId kind personId date status sessionId classId arm revision updatedAt",
  Invoice:
    "schoolId studentId sessionId termId classId reference studentName admissionNumber sessionName termName className currency lines billedMinor discountMinor adjustmentMinor paidMinor balanceMinor revision createdAt",
  Payment:
    "schoolId studentId invoiceId reference requestKey amountMinor balanceAfterMinor periodLabel className paidOn methodName status invoiceReference studentName admissionNumber createdByName reversalReason reversedByName reversedAt createdAt updatedAt",
  FeeClearance: "schoolId studentId sessionId termId enabled exempt",
  Examination:
    "schoolId name sessionId termId classId sessionName termName className status publicationNumber",
  ReportCard: "schoolId examinationId studentId publication snapshot createdAt",
  TimetableEntry:
    "schoolId sessionId termId classId subjectId staffId arm kind day period startMinute endMinute className subjectName staffName status revision updatedAt",
  HomeworkAssignment:
    "schoolId staffId sessionId termId classId subjectId arm title instructions deadline allowLate maxScore status revision cohortIds attachments className subjectName teacherName publishedAt updatedAt",
  HomeworkSubmission:
    "schoolId homeworkId studentId text attachments status revision assignmentRevision submittedAt late score feedback gradedAt",
  HomeworkAttachment:
    "schoolId homeworkId submissionId studentId name contentType bytes sha256 data createdAt",
  Announcement:
    "schoolId title body priority scope recipientRoles targetClassIds recipientIds sessionId termId classId subjectId arm publishAt expiresAt status revision authorName authorRole staffId className subjectName sessionName termName updatedAt",
  AnnouncementRead: "schoolId noticeId userId childId version read readAt",
  SchoolLogo: "schoolId contentType data",
};
const allowed = Object.fromEntries(
  Object.entries(cloudFields).map(([name, fields]) => [
    name,
    new Set(["_id", ...fields.split(" ")]),
  ]),
);
export async function portalProjection(
  schoolId,
  session,
  db = mongoose.connection.db,
) {
  const payload = {};
  let count = 0,
    bytes = 0;
  for (const [name, fields] of Object.entries(cloudFields)) {
    let filter = name === "School" ? { _id: schoolId } : { schoolId };
    if (name === "User") filter.role = { $in: ["parent", "student"] };
    if (name === "Attendance") filter.kind = "student";
    if (name === "Examination") filter.status = "published";
    if (name === "HomeworkAssignment")
      filter.status = { $in: ["published", "closed"] };
    if (name === "Announcement") {
      filter.status = "published";
      filter.privateOwner = { $ne: true };
      filter.authorRole = { $in: ["school_admin", "teacher"] };
      filter.recipientRoles = { $in: ["student", "parent"] };
    }
    if (name === "ReportCard")
      filter.$or = payload.Examination.map((e) => ({
        examinationId: e._id,
        publication: e.publicationNumber,
      })).concat([{ _id: null }]);
    if (name === "HomeworkSubmission")
      filter.homeworkId = { $in: payload.HomeworkAssignment.map((a) => a._id) };
    if (name === "HomeworkAttachment")
      filter._id = {
        $in: [
          ...payload.HomeworkAssignment,
          ...payload.HomeworkSubmission,
        ].flatMap((a) => a.attachments || []),
      };
    if (name === "AnnouncementRead") {
      filter.noticeId = { $in: payload.Announcement.map((n) => n._id) };
      filter.userId = { $in: payload.User.map((u) => u._id) };
    }
    const projection = Object.fromEntries(
      ["_id", ...fields.split(" ")].map((f) => [f, 1]),
    );
    payload[name] = [];
    const cursor = db
      .collection(mongoose.model(name).collection.name)
      .find(filter, { projection, session })
      .sort({ _id: 1 })
      .limit(50001 - count);
    for await (const row of cursor) {
      bytes += mongoose.mongo.BSON.calculateObjectSize(row);
      if (++count > 50000 || bytes > MAX_SNAPSHOT)
        fail(
          413,
          "Cloud portal projection exceeds its bounded snapshot limit; no partial snapshot was sent.",
        );
      payload[name].push(row);
    }
  }
  // Only current published cards, and only files/submissions of published work.
  const exams = new Map(
    payload.Examination.map((e) => [String(e._id), e.publicationNumber]),
  );
  payload.ReportCard = payload.ReportCard.filter(
    (c) => exams.get(String(c.examinationId)) === c.publication,
  );
  const work = new Set(payload.HomeworkAssignment.map((a) => String(a._id)));
  payload.HomeworkSubmission = payload.HomeworkSubmission.filter((s) =>
    work.has(String(s.homeworkId)),
  );
  const files = new Set(
    [...payload.HomeworkAssignment, ...payload.HomeworkSubmission]
      .flatMap((a) => a.attachments || [])
      .map(String),
  );
  payload.HomeworkAttachment = payload.HomeworkAttachment.filter((f) =>
    files.has(String(f._id)),
  );
  const accounts = new Set(payload.User.map((u) => String(u._id)));
  payload.Announcement = payload.Announcement.filter((row) => {
    if (!row.recipientIds?.length) return true;
    row.recipientIds = row.recipientIds.filter((id) =>
      accounts.has(String(id)),
    );
    return row.recipientIds.length > 0;
  });
  const notices = new Set(payload.Announcement.map((n) => String(n._id)));
  payload.AnnouncementRead = payload.AnnouncementRead.filter(
    (r) => notices.has(String(r.noticeId)) && accounts.has(String(r.userId)),
  );
  return payload;
}
export function validateProjection(payload, peer) {
  if (
    !payload ||
    typeof payload !== "object" ||
    Object.keys(payload).sort().join() !==
      Object.keys(cloudFields).sort().join()
  )
    fail(400, "Unsupported cloud projection inventory.");
  let count = 0;
  for (const [name, rows] of Object.entries(payload)) {
    if (!Array.isArray(rows) || (count += rows.length) > 50000)
      fail(413, "Cloud snapshot contains too many records.");
    const ids = new Set();
    for (const row of rows) {
      if (
        !row ||
        !(row._id instanceof mongoose.Types.ObjectId) ||
        !/^[a-f0-9]{24}$/.test(String(row._id)) ||
        ids.has(String(row._id)) ||
        Object.keys(row).some((k) => !allowed[name].has(k))
      )
        fail(400, "Invalid cloud record fields or identity.");
      ids.add(String(row._id));
      if (name === "School" && row.portalLicense !== undefined) {
        const license = z
          .object({
            state: z.string().min(1).max(32),
            readOnly: z.boolean(),
            expiresAt: z.iso.datetime().nullable(),
            reminder: z.string().max(500).nullable(),
          })
          .strict()
          .safeParse(row.portalLicense);
        if (!license.success) fail(400, "Invalid portal license metadata.");
      }
      if (
        name === "School"
          ? String(row._id) !== peer.schoolId ||
            row.schoolCode !== peer.schoolCode
          : !(row.schoolId instanceof mongoose.Types.ObjectId) ||
            String(row.schoolId) !== peer.schoolId
      )
        fail(403, "Foreign school record rejected.");
      if (
        name === "User" &&
        (!["parent", "student"].includes(row.role) ||
          !/^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(row.passwordHash || ""))
      )
        fail(403, "Only portal account hashes may be synchronized.");
      if (
        name === "User" &&
        (Number(row.passwordHash.slice(4, 6)) < 4 ||
          Number(row.passwordHash.slice(4, 6)) > 14)
      )
        fail(400, "Portal password hash cost is outside the supported range.");
      try {
        if (name === "HomeworkAttachment") validateStoredHomeworkFile(row);
        if (name === "SchoolLogo") {
          const bytes = Buffer.isBuffer(row.data)
            ? row.data
            : Buffer.from(row.data.value ? row.data.value() : row.data.buffer);
          decodeLogo({
            contentType: row.contentType,
            data: bytes.toString("base64"),
          });
        }
      } catch {
        fail(400, "Cloud attachment integrity or type validation failed.");
      }
      if (name === "Attendance" && row.kind !== "student")
        fail(403, "Staff attendance is not a portal record.");
      if (name === "Examination" && row.status !== "published")
        fail(403, "Unpublished results rejected.");
      if (
        name === "HomeworkAssignment" &&
        !["published", "closed"].includes(row.status)
      )
        fail(403, "Draft homework rejected.");
      if (name === "Announcement" && row.status !== "published")
        fail(403, "Draft notice rejected.");
      if (name === "Announcement") {
        if (
          !["school_admin", "teacher"].includes(row.authorRole) ||
          !Array.isArray(row.recipientRoles) ||
          !row.recipientRoles.some((role) =>
            ["student", "parent"].includes(role),
          )
        )
          fail(403, "Private notices cannot enter a portal replica.");
        for (const [field, max] of [
          ["recipientIds", 200],
          ["targetClassIds", 100],
        ]) {
          if (
            row[field] !== undefined &&
            (!Array.isArray(row[field]) ||
              row[field].length > max ||
              new Set(row[field].map(String)).size !== row[field].length)
          )
            fail(400, "Invalid notice recipient selectors.");
        }
      }
    }
  }
  if (payload.School.length !== 1)
    fail(400, "A cloud snapshot requires one school identity.");
  // All non-actor top-level references must belong to this projection. No foreign
  // IDs can be smuggled into populate/read paths even with a valid school key.
  const sets = Object.fromEntries(
    Object.entries(payload).map(([n, rows]) => [
      n,
      new Set(rows.map((r) => String(r._id))),
    ]),
  );
  const refs = {
    studentId: "Student",
    guardianId: "Guardian",
    classId: "SchoolClass",
    subjectId: "Subject",
    staffId: "Staff",
    sessionId: "AcademicSession",
    termId: "AcademicTerm",
    examinationId: "Examination",
    invoiceId: "Invoice",
    homeworkId: "HomeworkAssignment",
    submissionId: "HomeworkSubmission",
    noticeId: "Announcement",
    userId: "User",
    recipientIds: "User",
    targetClassIds: "SchoolClass",
    childId: "Student",
    cohortIds: "Student",
    attachments: "HomeworkAttachment",
    classIds: "SchoolClass",
    subjectIds: "Subject",
  };
  for (const [name, rows] of Object.entries(payload))
    for (const row of rows)
      for (const [field, target] of Object.entries(refs)) {
        if (row[field] == null) continue;
        for (const value of Array.isArray(row[field])
          ? row[field]
          : [row[field]])
          if (!sets[target].has(String(value)))
            fail(400, `Cloud ${name} has an invalid ${field} reference.`);
      }
  for (const card of payload.ReportCard)
    if (
      !payload.Examination.some(
        (e) =>
          String(e._id) === String(card.examinationId) &&
          e.publicationNumber === card.publication,
      )
    )
      fail(400, "Stale result publication rejected.");
}
