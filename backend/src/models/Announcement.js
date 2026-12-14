import mongoose from "mongoose";
const ref = (model, required = true) => ({
  type: mongoose.Schema.Types.ObjectId,
  ref: model,
  required,
});
const schema = new mongoose.Schema(
  {
    schoolId: ref("School"),
    createdBy: ref("User"),
    updatedBy: ref("User"),
    staffId: { ...ref("Staff", false), default: null },
    authorRole: {
      type: String,
      enum: ["school_admin", "teacher", "super_admin"],
      required: true,
    },
    authorName: { type: String, required: true },
    privateOwner: { type: Boolean, default: false },
    ownerReplica: { type: Boolean, default: false },
    title: { type: String, required: true, maxlength: 160 },
    body: { type: String, required: true, maxlength: 10000 },
    priority: {
      type: String,
      enum: ["low", "normal", "high", "urgent"],
      default: "normal",
      required: true,
    },
    scope: { type: String, enum: ["school", "class"], required: true },
    recipientRoles: {
      type: [String],
      enum: ["school_admin", "teacher", "student", "parent"],
      required: true,
      validate: (v) => v.length > 0 && new Set(v).size === v.length,
    },
    targetClassIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
    recipientIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
    sessionId: { ...ref("AcademicSession", false), default: null },
    termId: { ...ref("AcademicTerm", false), default: null },
    classId: { ...ref("SchoolClass", false), default: null },
    subjectId: { ...ref("Subject", false), default: null },
    arm: { type: String, default: null, maxlength: 20 },
    publishAt: { type: Date, required: true },
    expiresAt: {
      type: Date,
      default: null,
      validate: function (v) {
        return !v || v > this.publishAt;
      },
    },
    status: {
      type: String,
      enum: ["draft", "published", "withdrawn"],
      default: "draft",
      required: true,
    },
    revision: { type: Number, default: 1, required: true },
    className: String,
    subjectName: String,
    sessionName: String,
    termName: String,
  },
  { timestamps: true },
);
schema.index({ schoolId: 1, status: 1, publishAt: -1, expiresAt: 1 });
schema.index({ schoolId: 1, createdBy: 1, updatedAt: -1 });
export const Announcement = mongoose.model("Announcement", schema);
const read = new mongoose.Schema(
  {
    schoolId: ref("School"),
    noticeId: ref("Announcement"),
    userId: ref("User"),
    childId: { ...ref("Student", false), default: null },
    version: { type: Number, required: true, min: 1 },
    read: { type: Boolean, required: true },
    readAt: { type: Date, default: null },
  },
  { timestamps: true },
);
read.index(
  { schoolId: 1, noticeId: 1, userId: 1, childId: 1 },
  { unique: true },
);
export const AnnouncementRead = mongoose.model("AnnouncementRead", read);
const audit = new mongoose.Schema(
  {
    schoolId: ref("School"),
    noticeId: ref("Announcement"),
    actorId: ref("User"),
    action: { type: String, required: true },
    reason: { type: String, required: true },
    before: mongoose.Schema.Types.Mixed,
    after: mongoose.Schema.Types.Mixed,
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
audit.index({ schoolId: 1, noticeId: 1, createdAt: -1 });
export const AnnouncementAudit = mongoose.model("AnnouncementAudit", audit);
