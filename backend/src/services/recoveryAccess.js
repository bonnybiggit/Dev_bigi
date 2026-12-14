import mongoose from "mongoose";
export async function temporaryRecoveryAccess(config, user, req) {
  if (
    config.DESKTOP_MODE !== true ||
    config.CLOUD_SYNC_MODE === "receiver" ||
    user.role !== "super_admin" ||
    user.schoolId ||
    !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress)
  )
    return false;
  const db = mongoose.connection.db;
  const installation = await db
    .collection("_desktopInstallation")
    .findOne({ _id: "installation", mode: "recovery", ownerId: user._id });
  return Boolean(
    installation && (await db.collection("schools").countDocuments({})) === 0,
  );
}
export const recoveryRoute = (req) =>
  /^\/api\/(?:auth\/me|school-backups\/replacement(?:\/.*)?|cloud-backups\/replacement\/(?:request|confirm|import))$/.test(
    req.originalUrl.split("?")[0],
  );
