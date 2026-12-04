import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { z } from "zod";
export const DAY = 86400000,
  GRACE = 7 * DAY;
export const schoolCodeInput = z
  .string()
  .regex(
    /^SCH-[A-F0-9]{8}-[A-F0-9]{4}-4[A-F0-9]{3}-[89AB][A-F0-9]{3}-[A-F0-9]{12}$/,
  );
export const packageInput = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
    name: z.string().trim().min(1).max(80),
    description: z.string().trim().max(500).default(""),
    currency: z.enum(["NGN", "USD", "GBP", "EUR", "GHS"]).default("NGN"),
    priceMinor: z.number().int().min(0).max(100000000000),
    trialDays: z.number().int().min(0).max(90).default(14),
    enabled: z.boolean().default(true),
  })
  .strict();
export const licensePayload = z
  .object({
    version: z.literal(1),
    licenseId: z.uuid(),
    serial: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    schoolCode: schoolCodeInput,
    schoolName: z.string().trim().min(1).max(160),
    installationId: z.uuid(),
    kind: z.enum(["trial", "subscription", "renewal", "transfer"]),
    package: packageInput,
    term: z.string().trim().min(1).max(120),
    amountMinor: z.number().int().min(0).max(100000000000),
    issuedAt: z.iso.datetime(),
    startsAt: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
    previousLicenseId: z.uuid().nullable(),
    previousInstallationId: z.uuid().nullable(),
  })
  .strict()
  .superRefine((p, ctx) => {
    if (
      +new Date(p.expiresAt) <= +new Date(p.startsAt) ||
      (p.kind === "transfer") !== !!p.previousInstallationId ||
      ((p.kind === "renewal" || p.kind === "transfer") && !p.previousLicenseId)
    )
      ctx.addIssue({
        code: "custom",
        message: "Invalid license period or predecessor.",
      });
  });
const pem = (v) => v?.replace(/\\n/g, "\n");
export function assertCustomerLicenseConfig(config) {
  if (
    config.LICENSE_MODE === "issuer" ||
    config.LICENSE_PRIVATE_KEY ||
    config.LICENSE_OWNER_ID
  )
    throw new Error(
      "Customer desktops cannot contain commercial owner credentials or license signing keys. Configure verifier mode with the public key only.",
    );
}
export function readLicenseConfig(env = process.env, installationId) {
  const mode = z
    .enum(["off", "verifier", "issuer"])
    .parse(env.LICENSE_MODE || "off");
  if (mode === "off") return { LICENSE_MODE: mode };
  const publicKey = createPublicKey(pem(env.LICENSE_PUBLIC_KEY));
  if (publicKey.asymmetricKeyType !== "ed25519")
    throw new Error("Licensing requires Ed25519 keys.");
  const result = {
    LICENSE_MODE: mode,
    LICENSE_PUBLIC_KEY: publicKey.export({ type: "spki", format: "pem" }),
    LICENSE_INSTALLATION_ID: z
      .uuid()
      .parse(env.LICENSE_INSTALLATION_ID || installationId),
  };
  if (mode === "verifier" && env.LICENSE_PRIVATE_KEY)
    throw new Error(
      "Verifier installations must not contain the license signing key.",
    );
  if (mode === "issuer") {
    const privateKey = createPrivateKey(pem(env.LICENSE_PRIVATE_KEY));
    if (
      privateKey.asymmetricKeyType !== "ed25519" ||
      createPublicKey(privateKey).export({ type: "spki", format: "pem" }) !==
        result.LICENSE_PUBLIC_KEY
    )
      throw new Error(
        "License signing key does not match the trusted public key.",
      );
    result.LICENSE_PRIVATE_KEY = privateKey.export({
      type: "pkcs8",
      format: "pem",
    });
    result.LICENSE_OWNER_ID = z
      .string()
      .regex(/^[a-f0-9]{24}$/)
      .parse(env.LICENSE_OWNER_ID);
  }
  return result;
}
export function signLicense(payload, privateKey) {
  const data = Buffer.from(
    JSON.stringify(licensePayload.parse(payload)),
  ).toString("base64url");
  return `SCL1.${data}.${sign(null, Buffer.from("SCL1." + data), privateKey).toString("base64url")}`;
}
export function verifyLicense(token, publicKey) {
  const value = z
    .string()
    .max(12000)
    .regex(/^SCL1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{86}$/)
    .parse(token);
  const [, data, signature] = value.split(".");
  if (
    !verify(
      null,
      Buffer.from("SCL1." + data),
      publicKey,
      Buffer.from(signature, "base64url"),
    )
  )
    throw new Error("Invalid license signature.");
  return licensePayload.parse(
    JSON.parse(Buffer.from(data, "base64url").toString("utf8")),
  );
}
export function licenseStatus(payload, now = new Date()) {
  const end = +new Date(payload.expiresAt),
    start = +new Date(payload.startsAt),
    time = +now;
  const state =
    time < start
      ? "pending"
      : time < end
        ? payload.kind === "trial"
          ? "trial"
          : "active"
        : time < end + GRACE
          ? "grace"
          : "expired";
  const daysRemaining = Math.max(0, Math.ceil((end - time) / DAY));
  return {
    state,
    readOnly: ["pending", "expired"].includes(state),
    daysRemaining,
    remainingSeconds: Math.max(0, Math.ceil((end - time) / 1000)),
    observedAt: now.toISOString(),
    graceEndsAt: new Date(end + GRACE).toISOString(),
    reminder:
      state === "grace"
        ? "Subscription expired. Renew before the seven-day grace period ends."
        : state === "expired"
          ? "Subscription expired. School records are read-only; backups and exports remain available."
          : daysRemaining <= 30
            ? `License expires in ${daysRemaining} day(s). Contact the platform owner to renew.`
            : null,
  };
}
