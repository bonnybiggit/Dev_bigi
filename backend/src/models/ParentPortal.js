import mongoose from "mongoose";
const ref = (model, required = true) => ({
  type: mongoose.Schema.Types.ObjectId,
  ref: model,
  required,
});
const audit = new mongoose.Schema(
  {
    schoolId: ref("School"),
    guardianId: ref("Guardian", false),
    studentId: ref("Student", false),
    termId: ref("AcademicTerm", false),
    actorId: ref("User"),
    action: { type: String, required: true },
    reason: { type: String, required: true },
    details: mongoose.Schema.Types.Mixed,
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
audit.index({ schoolId: 1, createdAt: -1 });
export const ParentPortalAudit = mongoose.model("ParentPortalAudit", audit);
const clearance = new mongoose.Schema(
  {
    schoolId: ref("School"),
    studentId: ref("Student"),
    sessionId: ref("AcademicSession"),
    termId: ref("AcademicTerm"),
    enabled: { type: Boolean, default: false, required: true },
    exempt: { type: Boolean, default: false, required: true },
    reason: { type: String, required: true },
    updatedBy: ref("User"),
  },
  { timestamps: true },
);
clearance.index({ schoolId: 1, studentId: 1, termId: 1 }, { unique: true });
export const FeeClearance = mongoose.model("FeeClearance", clearance);
