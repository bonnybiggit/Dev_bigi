import "dotenv/config";
import { isIP } from "node:net";
import { z } from "zod";
import { readOwnerMessageConfig } from "./services/ownerMessageProtocol.js";
import { readCloudConfig } from "./services/cloudProtocol.js";
import { readCloudBackupConfig } from "./services/cloudBackupProtocol.js";
import { cloudUrl } from "./services/cloudProtocol.js";
import { readLicenseConfig } from "./services/licenseProtocol.js";
import { readRegistrationConfig } from "./services/email.js";
export function readConfig(env = process.env) {
  const base = z
    .object({
      NODE_ENV: z
        .enum(["development", "production", "test"])
        .default("development"),
      PORT: z.coerce.number().int().min(1).max(65535).default(5000),
      MONGODB_URI: z.string().min(1),
      BACKUPS_ENABLED: z
        .enum(["true", "false"])
        .default("false")
        .transform((value) => value === "true"),
      TENANT_BACKUPS_ENABLED: z
        .enum(["true", "false"])
        .default("true")
        .transform((value) => value === "true"),
      TENANT_BACKUP_DIRECTORY: z.string().min(1).optional(),
      DNS_SERVERS: z
        .string()
        .default("")
        .transform((value) =>
          value.trim() ? value.split(",").map((server) => server.trim()) : [],
        )
        .pipe(
          z.array(
            z
              .string()
              .refine(
                (server) => isIP(server) !== 0,
                "Expected a DNS server IP address",
              ),
          ),
        ),
      JWT_SECRET: z.string().min(32),
      FRONTEND_ORIGIN: z.url(),
      CLOUD_PORTAL_STATIC: z
        .enum(["true", "false"])
        .default("false")
        .transform((value) => value === "true"),
    })
    .superRefine((config, context) => {
      if (
        /\/dev_bigi_cleanup_test_[a-f0-9]{24}(?:[?]|$)/.test(config.MONGODB_URI)
      )
        context.addIssue({
          code: "custom",
          path: ["MONGODB_URI"],
          message:
            "Dedicated cleanup test databases cannot run the school application.",
        });
      if (
        config.BACKUPS_ENABLED &&
        !/^mongodb:\/\/127\.0\.0\.1:\d+\/(dev_bigi_school_local|school_recovery_[a-f0-9]{24})\?replicaSet=[A-Za-z0-9_-]+$/.test(
          config.MONGODB_URI,
        )
      )
        context.addIssue({
          code: "custom",
          path: ["MONGODB_URI"],
          message:
            "Enabled backups require the dedicated local database; no Atlas/remote startup is allowed.",
        });
    })
    .parse(env);
  const cloud = readCloudConfig(env);
  if (base.CLOUD_PORTAL_STATIC && cloud.CLOUD_SYNC_MODE !== "receiver")
    throw new Error("Cloud portal hosting requires a dedicated receiver.");
  if (
    cloud.CLOUD_SYNC_MODE === "receiver" &&
    (base.BACKUPS_ENABLED || !base.FRONTEND_ORIGIN.startsWith("https://"))
  )
    throw new Error(
      "Cloud receivers require an HTTPS frontend and cannot enable local backup/recovery.",
    );
  const backupCloud = readCloudBackupConfig(env);
  if (
    backupCloud.CLOUD_BACKUP_MODE !== "off" &&
    cloud.CLOUD_SYNC_MODE === "receiver"
  )
    throw new Error(
      "Cloud backup services require a separate instance from the portal receiver.",
    );
  if (
    backupCloud.CLOUD_BACKUP_MODE === "vault" &&
    (base.BACKUPS_ENABLED || !base.FRONTEND_ORIGIN.startsWith("https://"))
  )
    throw new Error(
      "Cloud backup vault requires an HTTPS frontend origin and local backups disabled.",
    );
  const licenses = readLicenseConfig(env);
  if (
    licenses.LICENSE_MODE === "issuer" &&
    (cloud.CLOUD_SYNC_MODE === "receiver" ||
      backupCloud.CLOUD_BACKUP_MODE === "vault")
  )
    throw new Error("License issuance requires a separate owner installation.");
  const registration = readRegistrationConfig(env);
  if (
    registration.SELF_REGISTRATION_ENABLED &&
    licenses.LICENSE_MODE !== "issuer"
  )
    throw new Error("Self-registration requires license issuer mode.");
  const activation = env.LICENSE_ACTIVATION_URL
    ? { LICENSE_ACTIVATION_URL: cloudUrl(env.LICENSE_ACTIVATION_URL) }
    : {};
  return {
    ...base,
    ...readOwnerMessageConfig(env),
    ...cloud,
    ...backupCloud,
    ...licenses,
    ...registration,
    ...activation,
  };
}
