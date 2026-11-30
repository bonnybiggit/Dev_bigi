import mongoose from "mongoose";
const ref = (model, required = true) => ({
  type: mongoose.Schema.Types.ObjectId,
  ref: model,
  required,
});
const schema = new mongoose.Schema(
  {
    schoolId: ref("School"),
    staffId: ref("Staff"),
    sessionId: ref("AcademicSession"),
    termId: ref("AcademicTerm"),
    classId: ref("SchoolClass"),
    subjectId: ref("Subject"),
    arm: { type: String, default: "", maxlength: 20 },
    title: { type: String, required: true, maxlength: 160 },
    instructions: { type: String, required: true, maxlength: 8000 },
    deadline: { type: Date, required: true },
    allowLate: { type: Boolean, default: true },
    maxScore: {
      type: Number,
      required: true,
      min: 1,
      max: 1000,
      validate: Number.isInteger,
    },
    status: {
      type: String,
      enum: ["draft", "published", "closed"],
      default: "draft",
      required: true,
    },
    revision: { type: Number, default: 1, required: true },
    cohortIds: [ref("Student")],
    attachments: [ref("HomeworkAttachment")],
    className: String,
    subjectName: String,
    teacherName: String,
    createdBy: ref("User"),
    updatedBy: ref("User"),
    publishedAt: Date,
  },
  { timestamps: true },
);
schema.index({
  schoolId: 1,
  staffId: 1,
  sessionId: 1,
  termId: 1,
  createdAt: -1,
});
schema.index({ schoolId: 1, cohortIds: 1, status: 1 });
export const HomeworkAssignment = mongoose.model("HomeworkAssignment", schema);
const submission = new mongoose.Schema(
  {
    schoolId: ref("School"),
    homeworkId: ref("HomeworkAssignment"),
    studentId: ref("Student"),
    text: { type: String, default: "", maxlength: 12000 },
    attachments: [ref("HomeworkAttachment")],
    status: {
      type: String,
      enum: ["submitted", "graded", "returned"],
      required: true,
    },
    revision: { type: Number, default: 1, required: true },
    assignmentRevision: { type: Number, required: true },
    submittedAt: { type: Date, required: true },
    late: { type: Boolean, required: true },
    score: { type: Number, default: null, min: 0, max: 1000 },
    feedback: { type: String, default: "", maxlength: 4000 },
    gradedBy: ref("User", false),
    gradedAt: Date,
  },
  { timestamps: true },
);
submission.index(
  { schoolId: 1, homeworkId: 1, studentId: 1 },
  { unique: true },
);
export const HomeworkSubmission = mongoose.model(
  "HomeworkSubmission",
  submission,
);
const attachment = new mongoose.Schema(
  {
    schoolId: ref("School"),
    homeworkId: ref("HomeworkAssignment"),
    submissionId: ref("HomeworkSubmission", false),
    studentId: ref("Student", false),
    name: { type: String, required: true, maxlength: 100 },
    contentType: {
      type: String,
      enum: ["image/png", "image/jpeg", "text/plain"],
      required: true,
    },
    bytes: { type: Number, required: true, min: 1, max: 262144 },
    sha256: { type: String, required: true },
    data: { type: Buffer, required: true, select: false },
    createdBy: ref("User"),
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
attachment.index({ schoolId: 1, homeworkId: 1, submissionId: 1 });
export const HomeworkAttachment = mongoose.model(
  "HomeworkAttachment",
  attachment,
);
const audit = new mongoose.Schema(
  {
    schoolId: ref("School"),
    homeworkId: ref("HomeworkAssignment"),
    submissionId: ref("HomeworkSubmission", false),
    actorId: ref("User"),
    action: { type: String, required: true },
    reason: { type: String, required: true },
    before: mongoose.Schema.Types.Mixed,
    after: mongoose.Schema.Types.Mixed,
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
audit.index({ schoolId: 1, homeworkId: 1, createdAt: -1 });
export const HomeworkAudit = mongoose.model("HomeworkAudit", audit);
