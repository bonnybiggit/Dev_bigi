import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import mongoose from "mongoose";
import bcrypt from "bcrypt";
import { z } from "zod";
import { School } from "../models/School.js";
import { User } from "../models/User.js";
import {
  registrationInput,
  registrationProof,
} from "../validation/registration.js";
import { schoolCodeInput } from "../services/licenseProtocol.js";
import { cloudJson } from "../services/cloudProtocol.js";
import { fail } from "../services/schoolConfiguration.js";

// Only the configured HTTPS issuer receives registration traffic. The customer
// backend never receives a signing key and never provisions a platform account.
export function customerRegistrationRoutes(config, licenses, send = cloudJson) {
  const router = Router();
  const enabled =
    config.LICENSE_MODE === "verifier" &&
    Boolean(config.LICENSE_ACTIVATION_URL);
  router.get("/", (_req, res) =>
    res.json({
      enabled,
      customer: true,
      installationId: config.LICENSE_INSTALLATION_ID || null,
    }),
  );
  router.use((_req, _res, next) => {
    if (!enabled)
      fail(
        403,
        "Verified registration is unavailable. Ask the provider to configure the registration service; connect to an existing school or recover a backup instead.",
      );
    next();
  });
  router.use(
    rateLimit({
      windowMs: 600000,
      limit: 120,
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
  );
  const db = () => mongoose.connection.db;
  const pending = () => db().collection("_customerRegistration");
  let indexes;
  router.use(async (_req, _res, next) => {
    indexes ||= pending()
      .createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
      .catch((error) => {
        indexes = null;
        throw error;
      });
    await indexes;
    next();
  });
  async function empty(session) {
    if (
      (await User.countDocuments({}).session(session)) ||
      (await School.countDocuments({}).session(session)) ||
      (await db()
        .collection("_desktopInstallation")
        .findOne({ _id: "installation" }, { session }))
    )
      fail(
        409,
        "This installation already contains accounts or school data. Sign in, connect to its server, or use verified recovery.",
      );
  }
  async function remote(route, body) {
    try {
      return await send(
        config.LICENSE_ACTIVATION_URL,
        "/api/registration" + route,
        body,
        { maxResponse: 20000 },
      );
    } catch (error) {
      if (
        error.status === 409 &&
        error.registrationCode === "REGISTRATION_EMAIL_IN_USE"
      )
        fail(
          409,
          "This email is already registered. Use a different email for your school administrator, or sign in with the existing account. Keep your platform owner account separate.",
          "REGISTRATION_EMAIL_IN_USE",
        );
      if (error.status === 429)
        fail(
          429,
          "Please wait before requesting another code. You can try again in one minute; repeated requests may require a ten-minute wait.",
        );
      if ([404, 405].includes(error.status))
        fail(
          503,
          "Email recovery is not yet available on the registration service. Contact your provider; keep this screen open and do not register again.",
        );
      if ([400, 403, 409, 429].includes(error.status))
        fail(
          error.status,
          "Registration or verification was not accepted. Check your details and code; existing schools should sign in or recover.",
        );
      fail(
        503,
        "Registration service is unavailable. Retry with the same verification details; no local school has been replaced.",
      );
    }
  }
  router.post("/", async (req, res) => {
    await empty(null);
    const value = registrationInput.parse(req.body);
    if (
      value.installationId &&
      value.installationId !== config.LICENSE_INSTALLATION_ID
    )
      fail(403, "Registration belongs to a different installation.");
    const account = {
      name: value.account.name,
      email: value.account.email,
      passwordHash: await bcrypt.hash(value.account.password, 12),
    };
    const challenge = z
      .object({ registrationId: z.uuid(), challengeId: z.uuid() })
      .strict()
      .parse(
        await remote("", {
          ...value,
          installationId: config.LICENSE_INSTALLATION_ID,
        }),
      );
    await pending().insertOne({
      _id: challenge.registrationId,
      challengeId: challenge.challengeId,
      school: value.school,
      account,
      licenseChoice: value.licenseChoice,
      expiresAt: new Date(Date.now() + 600000),
    });
    res.status(202).json(challenge);
  });
  const challengeInput = z
    .object({
      registrationId: z.uuid(),
      challengeId: z.uuid(),
      email: z
        .email()
        .max(254)
        .transform((value) => value.toLowerCase())
        .optional(),
      details: registrationInput.optional(),
    })
    .strict();
  router.post("/challenge", async (req, res) => {
    await empty(null);
    const value = challengeInput.parse(req.body);
    const row = await pending().findOne({
      _id: value.registrationId,
      challengeId: value.challengeId,
      completed: { $ne: true },
      expiresAt: { $gt: new Date() },
    });
    if (!row)
      fail(
        403,
        "Registration is invalid or expired. Return to your details and request a new code.",
      );
    const details = value.details
      ? { ...value.details, installationId: config.LICENSE_INSTALLATION_ID }
      : undefined;
    const account = details
      ? {
          name: details.account.name,
          email: details.account.email,
          passwordHash: await bcrypt.hash(details.account.password, 12),
        }
      : { ...row.account, email: value.email || row.account.email };
    const challenge = z
      .object({ registrationId: z.uuid(), challengeId: z.uuid() })
      .strict()
      .parse(
        await remote("/challenge", {
          ...value,
          ...(details ? { details } : {}),
        }),
      );
    if (challenge.registrationId !== row._id)
      fail(403, "Registration identity does not match this installation.");
    await pending().updateOne(
      { _id: row._id, challengeId: value.challengeId },
      {
        $set: {
          challengeId: challenge.challengeId,
          account,
          ...(details
            ? { school: details.school, licenseChoice: details.licenseChoice }
            : {}),
          expiresAt: new Date(Date.now() + 600000),
        },
      },
    );
    res.status(202).json(challenge);
  });
  router.post("/status", async (req, res) => {
    const value = challengeInput
      .omit({ email: true, details: true })
      .parse(req.body);
    if (
      !(await pending().findOne({
        _id: value.registrationId,
        challengeId: value.challengeId,
        completed: { $ne: true },
        expiresAt: { $gt: new Date() },
      }))
    )
      fail(403, "Registration is invalid or expired. Request a new code.");
    const status = z
      .object({
        email: z.email(),
        retryAfterSeconds: z.number().int().min(0).max(600),
        delivery: z.enum(["sent", "queued", "delayed", "failed"]),
      })
      .strict()
      .parse(await remote("/status", value));
    res.json(status);
  });
  const finish = async (req, res) => {
    const proof = registrationProof.parse(req.body);
    const row = await pending().findOne({
      _id: proof.registrationId,
      challengeId: proof.challengeId,
      expiresAt: { $gt: new Date() },
    });
    if (!row)
      fail(403, "Registration is invalid or expired. Request a new code.");
    let response;
    try {
      response = await remote("/verify", proof);
    } catch (error) {
      if (error.status !== 403) throw error;
      response = await remote("/complete", proof);
    }
    const result = z
      .object({
        schoolId: z.string().regex(/^[a-f\d]{24}$/i),
        schoolCode: schoolCodeInput,
        administratorId: z.string().regex(/^[a-f\d]{24}$/i),
        installationId: z.uuid(),
        licenseChoice: z.enum(["trial", "owner"]),
        expiresAt: z.iso.datetime().nullable(),
        token: z.string().max(12000).nullable(),
      })
      .strict()
      .parse(response);
    if (
      result.installationId !== config.LICENSE_INSTALLATION_ID ||
      result.licenseChoice !== row.licenseChoice
    )
      fail(403, "Registration identity does not match this installation.");
    let license;
    if (row.licenseChoice === "trial") {
      license = licenses.decode(result.token);
      if (
        license.kind !== "trial" ||
        license.schoolCode !== result.schoolCode ||
        license.schoolName !== row.school.name ||
        license.installationId !== config.LICENSE_INSTALLATION_ID ||
        +new Date(license.expiresAt) <= Date.now()
      )
        fail(
          403,
          "Trial license does not match the verified school and installation.",
        );
    }
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const current = await pending().findOne({ _id: row._id }, { session });
        if (current?.completed) return;
        await empty(session);
        const userId = new mongoose.Types.ObjectId(result.administratorId);
        const schoolId = new mongoose.Types.ObjectId(result.schoolId);
        await db().collection("_desktopInstallation").insertOne(
          {
            _id: "installation",
            mode: "customer",
            schoolId,
            ownerId: userId,
            createdAt: new Date(),
          },
          { session },
        );
        await School.create(
          [
            {
              ...row.school,
              _id: schoolId,
              schoolCode: result.schoolCode,
              email: row.account.email,
              createdBy: userId,
              backupOwnerId: userId,
            },
          ],
          { session },
        );
        await User.create(
          [
            {
              ...row.account,
              emailVerifiedAt: new Date(),
              _id: userId,
              role: "school_admin",
              schoolId,
              mustChangePassword: false,
            },
          ],
          { session },
        );
        if (license)
          await licenses.table("Installed").insertOne(
            {
              _id: `${config.LICENSE_INSTALLATION_ID}:${result.schoolCode}`,
              serial: license.serial,
              token: result.token,
              retired: false,
              importedAt: new Date(),
            },
            { session },
          );
        await db().collection("_desktopAudit").insertOne(
          {
            action: "customer_email_verified_and_registered",
            schoolId,
            schoolCode: result.schoolCode,
            administratorId: userId,
            registrationId: row._id,
            licenseChoice: row.licenseChoice,
            createdAt: new Date(),
          },
          { session },
        );
        await pending().updateOne(
          { _id: row._id },
          { $set: { completed: true }, $unset: { account: "" } },
          { session },
        );
      });
    } finally {
      await session.endSession();
    }
    const { token: _token, administratorId: _admin, ...safe } = result;
    res.json(safe);
  };
  router.post("/verify", finish);
  router.post("/complete", finish);
  return router;
}
