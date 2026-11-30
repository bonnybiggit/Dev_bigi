import mongoose from "mongoose";
const ref = (name, required = true) => ({
  type: mongoose.Schema.Types.ObjectId,
  ref: name,
  required,
});
const schema = new mongoose.Schema(
  {
    schoolId: ref("School"),
    sessionId: ref("AcademicSession"),
    termId: ref("AcademicTerm"),
    classId: ref("SchoolClass"),
    arm: { type: String, default: "", maxlength: 20 },
    kind: { type: String, enum: ["lesson", "break"], required: true },
    day: { type: Number, min: 1, max: 7, required: true },
    period: { type: String, trim: true, maxlength: 60, required: true },
    startMinute: { type: Number, min: 0, max: 1439, required: true },
    endMinute: { type: Number, min: 1, max: 1440, required: true },
    subjectId: { ...ref("Subject", false), default: null },
    staffId: { ...ref("Staff", false), default: null },
    className: String,
    subjectName: String,
    staffName: String,
    status: {
      type: String,
      enum: ["active", "inactive"],
      default: "active",
      required: true,
    },
    revision: { type: Number, default: 1, required: true },
    createdBy: ref("User"),
    updatedBy: ref("User"),
  },
  { timestamps: true },
);
// Path validators also run during synchronous archive validation.
for (const field of ["day", "startMinute", "endMinute"])
  schema
    .path(field)
    .validate(
      Number.isInteger,
      "Use whole numbers for timetable days and minutes",
    );
schema.path("endMinute").validate(function (value) {
  return value > this.startMinute;
}, "End time must follow start time");
for (const field of ["subjectId", "staffId"])
  schema.path(field).validate(function (value) {
    return this.kind === "lesson" ? Boolean(value) : value == null;
  }, "Lessons require a subject and teacher; breaks carry neither");
schema.index({
  schoolId: 1,
  termId: 1,
  day: 1,
  classId: 1,
  arm: 1,
  startMinute: 1,
});
schema.index({ schoolId: 1, staffId: 1, day: 1, status: 1 });
export const TimetableEntry = mongoose.model("TimetableEntry", schema);
const audit = new mongoose.Schema(
  {
    schoolId: ref("School"),
    timetableId: ref("TimetableEntry"),
    sessionId: ref("AcademicSession"),
    termId: ref("AcademicTerm"),
    actorId: ref("User"),
    action: { type: String, required: true },
    reason: { type: String, required: true },
    before: mongoose.Schema.Types.Mixed,
    after: mongoose.Schema.Types.Mixed,
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
audit.index({ schoolId: 1, timetableId: 1, createdAt: -1 });
export const TimetableAudit = mongoose.model("TimetableAudit", audit);
