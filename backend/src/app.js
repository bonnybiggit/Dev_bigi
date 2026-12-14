import express from "express";
import helmet from "helmet";
import cors from "cors";
import cookieParser from "cookie-parser";
import mongoose from "mongoose";
import { ZodError } from "zod";
import { notificationRoutes } from "./routes/notifications.js";
import { OwnerMessageService } from "./services/ownerMessages.js";
import { ownerMessageRoutes } from "./routes/ownerMessages.js";
import { searchRoutes } from "./routes/search.js";
import { authRoutes } from "./routes/auth.js";
import { schoolRoutes } from "./routes/schools.js";
import { schoolWorkspaceRoutes } from "./routes/schoolWorkspace.js";
import { ConfigurationError } from "./services/schoolConfiguration.js";
import { examinationRoutes } from "./routes/examinations.js";
import { teacherRoutes } from "./routes/teacher.js";
import { studentPortalRoutes } from "./routes/studentPortal.js";
import { parentPortalRoutes } from "./routes/parentPortal.js";
import { brandingRoutes } from "./routes/branding.js";
import { backupRoutes, buildBackupService } from "./routes/backups.js";
import { desktopRoutes } from "./routes/desktop.js";
import { tenantBackupRoutes } from "./routes/tenantBackups.js";
import { TenantBackupService } from "./services/tenantBackups.js";
import { CloudSyncService } from "./services/cloudSync.js";
import { cloudSyncRoutes } from "./routes/cloudSync.js";
import { CloudBackupService } from "./services/cloudBackups.js";
import { cloudBackupRoutes } from "./routes/cloudBackups.js";
import { LicenseService } from "./services/licenses.js";
import { licenseRoutes } from "./routes/licenses.js";
import { registrationRoutes } from "./routes/registration.js";
import { EmailOutbox } from "./services/emailOutbox.js";
import { assertCustomerLicenseConfig } from "./services/licenseProtocol.js";
export function createApp(
  config,
  {
    backups = buildBackupService(config),
    tenantBackups = new TenantBackupService(config),
    cloudSync = new CloudSyncService(config),
    cloudBackups = new CloudBackupService(config, { tenantBackups }),
    licenses = new LicenseService(config),
    emailOutbox = new EmailOutbox(config),
    registrationTransport,
  } = {},
) {
  if (config.DESKTOP_MODE === true) assertCustomerLicenseConfig(config);
  const app = express();
  app.disable("x-powered-by");
  app.locals.backups = backups;
  app.locals.tenantBackups = tenantBackups;
  app.locals.cloudBackups = cloudBackups;
  app.locals.cloudSync = cloudSync;
  app.locals.licenses = licenses;
  app.locals.ownerMessages = new OwnerMessageService(config, licenses);
  app.locals.emailOutbox = emailOutbox;
  app.use(
    helmet(),
    cors({ origin: config.FRONTEND_ORIGIN, credentials: true }),
    (req, res, next) =>
      express.json({
        limit:
          config.CLOUD_BACKUP_MODE === "vault" &&
          req.path === "/api/cloud-backups/rpc"
            ? "400kb"
            : config.CLOUD_SYNC_MODE === "receiver" &&
                req.path === "/api/cloud-sync/receive"
              ? "12mb"
              : ["/api/school/profile/logo", "/api/student/passport"].includes(req.path)
                ? "360kb"
                : /^\/api\/(teacher|student)\/homework(?:\/[a-f\d]{24}(?:\/submission)?)?$/i.test(
                      req.path,
                    )
                  ? "1100kb"
                  : "64kb",
      })(req, res, next),
    cookieParser(),
  );
  app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (
      !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
      !(
        config.CLOUD_BACKUP_MODE === "vault" &&
        req.path === "/cloud-backups/rpc"
      ) &&
      !(
        config.CLOUD_SYNC_MODE === "receiver" &&
        req.path === "/cloud-sync/receive"
      ) &&
      req.path !== "/licenses/activation/exchange" &&
      !(config.LICENSE_MODE === "issuer" && !req.get("origin") && req.path === "/owner-messages/exchange") &&
      !(
        config.LICENSE_MODE === "issuer" &&
        !req.get("origin") &&
        /^\/registration(?:\/(?:verify|complete|status|challenge))?\/?$/.test(
          req.path,
        )
      ) &&
      req.get("origin") !== config.FRONTEND_ORIGIN
    )
      return res.status(403).json({ message: "Untrusted request origin." });
    next();
  });
  if (config.CLOUD_SYNC_MODE === "receiver")
    app.use("/api", (req, res, next) => {
      const auth = /^\/auth\/(parent-login|student-login|me|logout)$/.test(
        req.path,
      );
      const read =
        ["GET", "HEAD", "OPTIONS"].includes(req.method) &&
        /^\/(student(?:\/|$)|parent(?:\/|$)|branding\/|cloud-sync\/(?:info|replica)$|licenses\/status$|notifications(?:\/|$)|search$|health$)/.test(
          req.path,
        );
      if (auth || read || req.path === "/cloud-sync/receive") return next();
      res.status(403).json({
        message:
          "Remote portal is read-only. Use the school LAN for changes, submissions and password setup.",
        code: "CLOUD_READ_ONLY",
      });
    });
  app.get("/api/health", (_req, res) => {
    const connected = mongoose.connection.readyState === 1;
    res.status(connected ? 200 : 503).json({
      status: connected ? "ok" : "unavailable",
      database: connected ? "connected" : "disconnected",
    });
  });
  if (config.CLOUD_BACKUP_MODE === "vault")
    app.use("/api", (req, res, next) =>
      req.path === "/cloud-backups/rpc"
        ? next()
        : res.status(403).json({
            message:
              "Cloud backup vault accepts only backup protocol requests.",
          }),
    );
  app.use(
    "/api/registration",
    registrationRoutes(config, licenses, emailOutbox, registrationTransport),
  );
  app.use("/api/auth", authRoutes(config));
  app.use("/api/notifications", notificationRoutes(config));
  app.use("/api/owner-messages", ownerMessageRoutes(config, app.locals.ownerMessages, licenses));
  app.use("/api/search", searchRoutes(config));
  app.use("/api/licenses", licenseRoutes(config, licenses));
  app.use(
    "/api/cloud-backups",
    cloudBackupRoutes(config, cloudBackups, tenantBackups),
  );
  app.use("/api/cloud-sync", cloudSyncRoutes(config, cloudSync));
  app.use("/api/desktop", desktopRoutes(config));
  app.use("/api/backups", backupRoutes(config, backups));
  app.use("/api/school-backups", tenantBackupRoutes(config, tenantBackups));
  app.use("/api/branding", brandingRoutes(config));
  app.use("/api/teacher", teacherRoutes(config));
  app.use("/api/student", studentPortalRoutes(config));
  app.use("/api/parent", parentPortalRoutes(config));
  app.use("/api/schools", schoolRoutes(config));
  app.use("/api/school/examinations", examinationRoutes(config));
  app.use("/api/school", schoolWorkspaceRoutes(config));
  app.use((_req, res) =>
    res.status(404).json({ message: "Endpoint not found." }),
  );
  app.use((error, _req, res, _next) => {
    if (error instanceof ConfigurationError)
      return res.status(error.status).json({
        message: error.message,
        ...(error.code ? { code: error.code } : {}),
      });
    if (error instanceof ZodError)
      return res.status(400).json({
        message: "Please check the submitted data.",
        errors: error.issues.map(({ path, message }) => ({
          field: path.join("."),
          message,
        })),
      });
    if (error.code === 11000)
      return res.status(409).json({ message: "This record already exists." });
    if (error.type === "entity.parse.failed")
      return res.status(400).json({ message: "Invalid JSON body." });
    if (error.type === "entity.too.large")
      return res.status(413).json({ message: "Request is too large." });
    console.error("API request failed; raw error details suppressed.");
    res.status(500).json({ message: "An unexpected server error occurred." });
  });
  return app;
}
