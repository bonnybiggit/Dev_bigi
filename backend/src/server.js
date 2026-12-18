import mongoose from "mongoose";
import { readConfig } from "./config.js";
import { connectDB } from "./db.js";
import { createApp } from "./app.js";
import { initializeDatabase } from "./initializeDatabase.js";
import { cloudPortalHandler } from "./services/cloudPortalHost.js";
try {
  const config = readConfig();
  await connectDB(config.MONGODB_URI, config.DNS_SERVERS);
  await initializeDatabase();
  const app = createApp(config);
  const stopBackups = app.locals.backups?.start();
  const stopEmail = app.locals.emailOutbox.start();
  const stopSchoolSchedules = app.locals.tenantBackups.scheduler.start(
    app.locals.cloudBackups,
  );
  const stopCloudSync = app.locals.cloudSync.start();
  const isolated = process.argv.includes("--isolated-local");
  const port = isolated ? 5001 : config.PORT;
  const target = isolated ? { host: "127.0.0.1", port } : port;
  const server = cloudPortalHandler(config, app).listen(target, () =>
    console.log(`API listening on port ${port}`),
  );
  for (const signal of ["SIGINT", "SIGTERM"])
    process.on(signal, () => {
      const backupsStopped = stopBackups?.();
      const schoolSchedulesStopped = stopSchoolSchedules?.();
      const cloudStopped = stopCloudSync();
      const ownerMessagesStopped = app.locals.ownerMessages.stop();
      const emailStopped = stopEmail();
      server.close(async () => {
        await backupsStopped;
        await schoolSchedulesStopped;
        await cloudStopped;
        await ownerMessagesStopped;
        await emailStopped;
        await mongoose.disconnect();
        process.exit(0);
      });
    });
} catch (error) {
  console.error(
    "Startup failed:",
    error.name === "ZodError"
      ? "Check required backend environment variables."
      : "Unable to connect to MongoDB.",
  );
  process.exit(1);
}
