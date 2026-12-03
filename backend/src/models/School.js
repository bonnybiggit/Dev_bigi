import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
export const newSchoolCode = () => `SCH-${randomUUID().toUpperCase()}`;
const schoolSchema = new mongoose.Schema(
  {
    schoolCode: {
      type: String,
      required: true,
      immutable: true,
      default: newSchoolCode,
      match:
        /^SCH-[A-F0-9]{8}-[A-F0-9]{4}-4[A-F0-9]{3}-[89AB][A-F0-9]{3}-[A-F0-9]{12}$/,
    },
    backupOwnerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    archiveExternalActorIds: {
      type: [String],
      default: undefined,
      select: false,
    },
    studentFinanceEnabled: { type: Boolean, default: false },
    documentPrefix: { type: String, default: "SCH", maxlength: 12 },
    admissionPrivacyNotice: { type: String, default: "", maxlength: 2000 },
    applicationChecklist: { type: [String], default: undefined },
    name: { type: String, required: true, trim: true, maxlength: 160 },
    city: { type: String, required: true, trim: true },
    country: { type: String, required: true, trim: true },
    state: { type: String, trim: true, maxlength: 80, default: "" },
    lga: { type: String, trim: true, maxlength: 80, default: "" },
    town: { type: String, trim: true, maxlength: 80, default: "" },
    locationMode: {
      type: String,
      enum: ["structured", "manual"],
      default: "manual",
    },
    address: { type: String, trim: true, maxlength: 300, default: "" },
    phone: { type: String, trim: true, maxlength: 30, default: "" },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      maxlength: 254,
      default: "",
    },
    logoUrl: { type: String, maxlength: 2048, default: "" },
    configurationRevision: { type: Number, default: 0, select: false },
    schoolType: {
      type: String,
      enum: ["Nursery", "Primary", "Nursery and Primary", "Secondary", "Other"],
      required: true,
    },
    status: {
      type: String,
      enum: ["active", "suspended"],
      default: "active",
      index: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
  },
  { timestamps: true, optimisticConcurrency: true },
);
schoolSchema.index(
  { name: 1, city: 1, country: 1 },
  { unique: true, collation: { locale: "en", strength: 2 } },
);
schoolSchema.index(
  { schoolCode: 1 },
  {
    unique: true,
    partialFilterExpression: { schoolCode: { $type: "string" } },
  },
);
export const School = mongoose.model("School", schoolSchema);
// Add codes without changing existing IDs or any school records. CAS makes
// concurrent startup migration idempotent. Invalid existing codes fail closed.
export async function initializeSchoolCodes() {
  for await (const school of School.collection.find(
    { schoolCode: { $exists: false } },
    { projection: { _id: 1 } },
  ))
    await School.collection.updateOne(
      { _id: school._id, schoolCode: { $exists: false } },
      { $set: { schoolCode: newSchoolCode() } },
    );
  if (
    await School.collection.findOne({
      schoolCode: {
        $not: /^SCH-[A-F0-9]{8}-[A-F0-9]{4}-4[A-F0-9]{3}-[89AB][A-F0-9]{3}-[A-F0-9]{12}$/,
      },
    })
  )
    throw new Error(
      "Invalid permanent school code; existing identity was retained.",
    );
  await School.init();
}
