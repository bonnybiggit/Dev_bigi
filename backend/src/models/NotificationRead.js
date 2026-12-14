import mongoose from "mongoose";
const schema = new mongoose.Schema(
  {
    schoolId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "School",
      required: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    key: { type: String, required: true, maxlength: 200 },
    readAt: { type: Date, required: true },
  },
  { timestamps: true },
);
schema.index({ schoolId: 1, userId: 1, key: 1 }, { unique: true });
export const NotificationRead = mongoose.model("NotificationRead", schema);
