import mongoose from "mongoose";
import "../initializeDatabase.js";
import { fail } from "./schoolConfiguration.js";
import { validateStoredHomeworkFile } from "./homework.js";

// Versioned, fail-closed inventory. New school models must be reviewed here.
export const tenantModels = [
  "School",
  "User",
  "AcademicSession",
  "AcademicTerm",
  "SchoolClass",
  "Subject",
  "Staff",
  "Student",
  "Guardian",
  "StudentGuardian",
  "Attendance",
  "AttendanceAudit",
  "FinanceOption",
  "FeeStructure",
  "Invoice",
  "Payment",
  "InvoiceEntry",
  "FinanceAudit",
  "Examination",
  "Result",
  "ResultRevision",
  "ExaminationAudit",
  "ResultComment",
  "ReportCard",
  "TeacherAssignment",
  "TeacherAudit",
  "StudentPortalAudit",
  "DocumentCounter",
  "ReferenceReservation",
  "IssuedDocument",
  "AdmissionApplication",
  "StudentMedical",
  "AdmissionAudit",
  "SchoolLogo",
  "ParentPortalAudit",
  "FeeClearance",
  "TimetableEntry",
  "TimetableAudit",
  "HomeworkAssignment",
  "HomeworkSubmission",
  "HomeworkAttachment",
  "HomeworkAudit",
  "Announcement",
  "AnnouncementRead",
  "NotificationRead",
  "AnnouncementAudit",
].map((name) => mongoose.model(name));
export const inventory = new Map(
  tenantModels.map((model) => [model.collection.name, model]),
);
export const inventoryVersions = {
  parentportalaudits: 2,
  feeclearances: 2,
  timetableentries: 3,
  timetableaudits: 3,
  homeworkassignments: 4,
  homeworksubmissions: 4,
  homeworkattachments: 4,
  homeworkaudits: 4,
  announcements: 5,
  announcementreads: 5,
  notificationreads: 6,
  announcementaudits: 5,
};
const userFields = new Set(
  "_id name email passwordHash phone mustChangePassword sessionVersion role schoolId isActive studentId staffId guardianId createdAt updatedAt __v".split(
    " ",
  ),
);
export const tenantFilter = (name, schoolId) =>
  name === "schools"
    ? { _id: schoolId }
    : name === "users"
      ? {
          schoolId,
          role: { $in: ["school_admin", "teacher", "student", "parent"] },
        }
      : { schoolId };
export function portableRecord(name, record) {
  if (name !== "users") return record;
  return Object.fromEntries(
    Object.entries(record).filter(([key]) => userFields.has(key)),
  );
}
const same = (a, b) => String(a) === String(b);
const codePattern =
  /^SCH-[A-F0-9]{8}-[A-F0-9]{4}-4[A-F0-9]{3}-[89AB][A-F0-9]{3}-[A-F0-9]{12}$/;
export function checkManifest(manifest) {
  if (
    manifest.scope !== "school-v1" ||
    ![1, 2, 3, 4, 5, 6].includes(manifest.inventoryVersion) ||
    !/^[a-f0-9]{24}$/.test(manifest.schoolId || "") ||
    !codePattern.test(manifest.schoolCode || "") ||
    !/^[a-f0-9]{24}$/.test(manifest.ownerId || "") ||
    !Array.isArray(manifest.externalActorIds) ||
    manifest.externalActorIds.some((id) => !/^[a-f0-9]{24}$/.test(id)) ||
    manifest.schools?.length !== 1 ||
    manifest.schools[0].id !== manifest.schoolId
  )
    fail(
      400,
      "Not a valid single-school archive. Installation-wide backups use their existing recovery workflow.",
    );
}
export function recordIdentity(name, doc, manifest, sets) {
  if (name === "homeworkattachments") validateStoredHomeworkFile(doc);
  if (
    !inventory.has(name) ||
    !/^[a-f0-9]{24}$/.test(String(doc._id)) ||
    (name === "schools"
      ? !same(doc._id, manifest.schoolId) ||
        doc.schoolCode !== manifest.schoolCode ||
        !same(doc.backupOwnerId, manifest.ownerId)
      : !same(doc.schoolId, manifest.schoolId))
  )
    fail(
      400,
      "Archive contains an unexpected collection, school or permanent identity.",
    );
  if (
    name === "users" &&
    (!["school_admin", "teacher", "student", "parent"].includes(doc.role) ||
      Object.keys(doc).some((key) => !userFields.has(key)) ||
      !/^\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}$/.test(doc.passwordHash || ""))
  )
    fail(400, "Archive contains an invalid account or platform credentials.");
  const set = sets.get(name);
  const validation = new (inventory.get(name))(doc).validateSync();
  if (validation)
    fail(
      400,
      `Invalid school record in ${name}; no incomplete archive/restoration is allowed.`,
    );
  if (!set || set.has(String(doc._id)))
    fail(400, "Duplicate or unexpected archive record.");
  set.add(String(doc._id));
}
export const newSets = () =>
  new Map([...inventory.keys()].map((name) => [name, new Set()]));
const names = Object.fromEntries(
  tenantModels.map((m) => [m.modelName, m.collection.name]),
);
const aliases = {
  homeworkId: "HomeworkAssignment",
  submissionId: "HomeworkSubmission",
  attachments: "HomeworkAttachment",
  schoolId: "School",
  backupOwnerId: "User",
  studentId: "Student",
  studentIds: "Student",
  cohortIds: "Student",
  staffId: "Staff",
  classId: "SchoolClass",
  classIds: "SchoolClass",
  targetClassIds: "SchoolClass",
  recipientIds: "User",
  subjectId: "Subject",
  subjectIds: "Subject",
  sessionId: "AcademicSession",
  termId: "AcademicTerm",
  guardianId: "Guardian",
  guardianIds: "Guardian",
  examinationId: "Examination",
  resultId: "Result",
  attendanceId: "Attendance",
  assignmentId: "TeacherAssignment",
  sourceId: "TeacherAssignment",
  applicationId: "AdmissionApplication",
  documentId: "IssuedDocument",
  invoiceId: "Invoice",
  feeStructureId: "FeeStructure",
  categoryId: "FinanceOption",
  methodId: "FinanceOption",
  createdBy: "User",
  updatedBy: "User",
  actorId: "User",
  issuedBy: "User",
  publishedBy: "User",
  reversedBy: "User",
};
const actors = new Set([
  "createdBy",
  "updatedBy",
  "actorId",
  "issuedBy",
  "publishedBy",
  "reversedBy",
]);
export function validateRelationships(
  name,
  doc,
  manifest,
  sets,
  external = new Set(manifest.externalActorIds),
) {
  const check = (model, value, field) => {
    if (value == null || value === "") return;
    if (
      field === "methodId" &&
      ["cash", "bank_transfer", "pos", "other"].includes(value)
    )
      return;
    if (
      !sets.get(names[model])?.has(String(value)) &&
      !(model === "User" && actors.has(field) && external.has(String(value)))
    )
      fail(
        400,
        `School archive has a missing or foreign ${field} relationship.`,
      );
  };
  const schemaRefs = (schema, value) =>
    schema.eachPath((key, type) => {
      const item = key.split(".").reduce((o, k) => o?.[k], value);
      if (type.schema) {
        for (const entry of Array.isArray(item) ? item : [item])
          if (entry) schemaRefs(type.schema, entry);
      }
      const ref = type.options.ref || type.$embeddedSchemaType?.options.ref;
      if (ref)
        for (const id of Array.isArray(item) ? item : [item])
          check(ref, id, key);
    });
  schemaRefs(inventory.get(name).schema, doc);
  // Recurse into subdocuments and Mixed snapshots, including historical logos.
  const walk = (value) => {
    if (
      !value ||
      typeof value !== "object" ||
      value instanceof Date ||
      value._bsontype ||
      Buffer.isBuffer(value)
    )
      return;
    if (Array.isArray(value)) {
      value.forEach(walk);
      return;
    }
    for (const [field, item] of Object.entries(value)) {
      if (aliases[field])
        for (const id of Array.isArray(item) ? item : [item])
          check(aliases[field], id, field);
      if (field === "logoUrl" && typeof item === "string" && item) {
        const match = item.match(
          /^\/api\/branding\/schools\/([a-f\d]{24})\/logos\/([a-f\d]{24})$/i,
        );
        if (!match)
          fail(
            400,
            "An external logo cannot be included in a complete offline archive. Upload a local logo first.",
          );
        if (
          match[1] !== manifest.schoolId ||
          !sets.get(names.SchoolLogo).has(match[2])
        )
          fail(400, "Foreign or missing logo in school archive.");
      }
      walk(item);
    }
  };
  walk(doc);
  if (name === names.Attendance)
    check(
      doc.kind === "student" ? "Student" : "Staff",
      doc.personId,
      "personId",
    );
  if (name === names.ReferenceReservation)
    check(
      doc.kind === "APP"
        ? "AdmissionApplication"
        : doc.kind === "STD"
          ? "Student"
          : "IssuedDocument",
      doc.targetId,
      "targetId",
    );
  if (name === names.FinanceAudit) {
    const model = {
      invoice: "Invoice",
      payment: "Payment",
      fee_structure: "FeeStructure",
      structure: "FeeStructure",
      option: "FinanceOption",
      category: "FinanceOption",
      method: "FinanceOption",
    }[doc.entityType];
    if (!model) fail(400, "Unknown finance audit dependency.");
    check(model, doc.entityId, "entityId");
  }
  if (
    name === "users" &&
    ((doc.role === "teacher" && !doc.staffId) ||
      (doc.role === "student" && !doc.studentId) ||
      (doc.role === "parent" && !doc.guardianId))
  )
    fail(400, "Account link is missing.");
}
export async function sourceSelection(db, schoolId) {
  // Explicitly reject future, uninventoried school collections, not silently omit them.
  for (const model of Object.values(mongoose.models))
    if (model.schema.path("schoolId") && !inventory.has(model.collection.name))
      fail(409, "School backup inventory needs an update.");
  const platform = new Set([
    "_desktopInstallation",
    "_desktopAudit",
    "_backupHistory",
    "_backupAudit",
    "_backupSettings",
    "_backupLocks",
    "_recoveryProof",
    "_tenantBackupJobs",
    "_tenantBackupAudit",
    "_tenantBackupLocks",
    "_tenantBackupSchedules",
  ]);
  for (const c of await db.listCollections({}, { nameOnly: true }).toArray())
    if (
      !inventory.has(c.name) &&
      !platform.has(c.name) &&
      !c.name.startsWith("system.") &&
      (await db.collection(c.name).findOne({ schoolId }))
    )
      fail(
        409,
        `Uninventoried school collection: ${c.name}. No incomplete backup was created.`,
      );
  return {
    names: [...inventory.keys()],
    filter: (name) => tenantFilter(name, schoolId),
    transform: (name, bytes) =>
      mongoose.mongo.BSON.serialize(
        portableRecord(
          name,
          mongoose.mongo.BSON.deserialize(bytes, { promoteValues: false }),
        ),
      ),
    prepare: async (_db, session, manifest) => {
      const school = await db
        .collection("schools")
        .findOne({ _id: schoolId }, { session });
      if (
        !school ||
        !codePattern.test(school.schoolCode || "") ||
        !school.backupOwnerId
      )
        fail(409, "Assign a school backup owner and permanent code first.");
      Object.assign(manifest, {
        scope: "school-v1",
        inventoryVersion: 6,
        schoolId: String(schoolId),
        schoolCode: school.schoolCode,
        ownerId: String(school.backupOwnerId),
        externalActorIds: [],
      });
      const sets = newSets();
      let owner;
      for (const name of inventory.keys())
        for await (const row of db
          .collection(name)
          .find(tenantFilter(name, schoolId), { session })) {
          recordIdentity(name, portableRecord(name, row), manifest, sets);
          if (name === "users" && same(row._id, school.backupOwnerId))
            owner = row;
        }
      if (
        !owner ||
        owner.role !== "school_admin" ||
        !owner.isActive ||
        owner.mustChangePassword
      )
        fail(409, "An active owner with a completed password is required.");
      const referenced = new Set();
      const collect = (obj) => {
        if (
          !obj ||
          typeof obj !== "object" ||
          obj._bsontype ||
          obj instanceof Date ||
          Buffer.isBuffer(obj)
        )
          return;
        for (const [key, val] of Object.entries(obj)) {
          if (actors.has(key) && val && !sets.get("users").has(String(val)))
            referenced.add(String(val));
          collect(val);
        }
      };
      for (const name of inventory.keys())
        for await (const row of db
          .collection(name)
          .find(tenantFilter(name, schoolId), { session }))
          collect(row);
      for (const id of referenced) {
        const user =
          /^[a-f0-9]{24}$/.test(id) &&
          (await db
            .collection("users")
            .findOne({ _id: new mongoose.Types.ObjectId(id) }, { session }));
        if (
          user
            ? user.role !== "super_admin"
            : !(school.archiveExternalActorIds || []).includes(id)
        )
          fail(409, "A record refers to another school or a missing actor.");
      }
      manifest.externalActorIds = [...referenced].sort();
      for (const name of inventory.keys())
        for await (const row of db
          .collection(name)
          .find(tenantFilter(name, schoolId), { session }))
          validateRelationships(name, row, manifest, sets);
    },
  };
}
