import { Router } from "express";
import mongoose from "mongoose";
import bcrypt from "bcrypt";
import { randomUUID } from "node:crypto";
import { rateLimit } from "express-rate-limit";
import { School } from "../models/School.js";
import { User } from "../models/User.js";
import {
  registrationInput as input,
  registrationProof,
} from "../validation/registration.js";
import { customerRegistrationRoutes } from "./registrationCustomer.js";
import { EmailVerification } from "../services/emailVerification.js";
import { brandedEmail } from "../services/email.js";
import { fail } from "../services/schoolConfiguration.js";

export function registrationRoutes(config, licenses, outbox, transport) {
  if (config.DESKTOP_MODE === true)
    return customerRegistrationRoutes(config, licenses, transport);
  const router = Router();
  const enabled =
    config.SELF_REGISTRATION_ENABLED === true &&
    config.LICENSE_MODE === "issuer";
  router.get("/", (_req, res) => res.json({ enabled }));
  router.use((_req, _res, next) => {
    if (!enabled) fail(403, "Self-registration is unavailable.");
    next();
  });
  router.use(
    rateLimit({
      windowMs: 600000,
      limit: 10,
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
  );
  const collection = (name) =>
    mongoose.connection.db.collection("_registration" + name);
  const verification = new EmailVerification({
    collection,
    secret: config.REGISTRATION_OTP_SECRET,
    send: async (message) => {
      await collection("Pending").updateOne(
        { _id: message.schoolCode },
        { $set: { lastChallengeId: message.challengeId } },
      );
      await outbox.enqueue(
        `otp:${message.challengeId}`,
        {
          to: message.to,
          ...brandedEmail("Verify your email", [
            `Your verification code is ${message.code}. It expires in ten minutes.`,
          ]),
        },
        {
          kind: "otp",
          registrationId: message.schoolCode,
          challengeId: message.challengeId,
          expiresAt: new Date(Date.now() + 600000),
        },
      );
    },
  });
  let indexes;
  router.use(async (_req, _res, next) => {
    indexes ||= Promise.all(
      ["Pending", "Challenges", "Limits"].map((name) =>
        collection(name).createIndex(
          { expiresAt: 1 },
          { expireAfterSeconds: 0 },
        ),
      ),
    ).catch((error) => {
      indexes = null;
      throw error;
    });
    await indexes;
    next();
  });
  router.post("/", async (req, res) => {
    const value = input.parse(req.body);
    await verification.throttle(
      `email:${verification.proof(value.account.email)}`,
    );
    if (await User.exists({ email: value.account.email }))
      fail(409, "An account already uses this email. Sign in instead.");
    const registrationId = randomUUID();
    const pending = {
      _id: registrationId,
      school: value.school,
      licenseChoice: value.licenseChoice,
      installationId: value.installationId || config.LICENSE_INSTALLATION_ID,
      account: {
        name: value.account.name,
        email: value.account.email,
        passwordHash: await bcrypt.hash(value.account.password, 12),
      },
      expiresAt: new Date(Date.now() + 600000),
    };
    await collection("Pending").insertOne(pending);
    // The outbox only sends the latest challenge associated with this pending registration.
    const challenge = await verification.challenge(
      registrationId,
      value.account.email,
      "registration",
    );
    await collection("Pending").updateOne(
      { _id: registrationId },
      { $set: { lastChallengeId: challenge.challengeId } },
    );
    res.status(202).json({ registrationId, ...challenge });
  });
  router.post("/verify", async (req, res) => {
    const { registrationId, challengeId, code } = registrationProof.parse(
      req.body,
    );
    await verification.consume(
      { challengeId, code },
      registrationId,
      "registration",
    );
    // Retain verified state if provisioning is temporarily unavailable, allowing safe retries.
    await collection("Pending").updateOne(
      {
        _id: registrationId,
        lastChallengeId: challengeId,
        expiresAt: { $gt: new Date() },
      },
      { $set: { verifiedAt: new Date() } },
    );
    res.json(await completeRegistration(registrationId));
  });
  async function completeRegistration(id) {
    const session = await mongoose.startSession();
    let result;
    try {
      await session.withTransaction(async () => {
        const pending = await collection("Pending").findOne(
          {
            _id: id,
            verifiedAt: { $exists: true },
            expiresAt: { $gt: new Date() },
          },
          { session },
        );
        if (!pending) fail(403, "Registration is invalid or expired.");
        if (pending.completed) {
          result = pending.result;
          return;
        }
        const userId = new mongoose.Types.ObjectId();
        const [school] = await School.create(
          [
            {
              ...pending.school,
              createdBy: userId,
              backupOwnerId: userId,
              email: pending.account.email,
            },
          ],
          { session },
        );
        await User.create(
          [
            {
              _id: userId,
              ...pending.account,
              emailVerifiedAt: pending.verifiedAt,
              role: "school_admin",
              schoolId: school._id,
            },
          ],
          { session },
        );
        const trial =
          pending.licenseChoice === "owner"
            ? null
            : await licenses.provisionSelfServiceTrial(
                school,
                session,
                pending.installationId,
              );
        result = {
          schoolId: String(school._id),
          schoolCode: school.schoolCode,
          administratorId: String(userId),
          installationId: pending.installationId,
          licenseChoice: pending.licenseChoice || "trial",
          expiresAt: trial?.payload.expiresAt || null,
          token: trial?.token || null,
        };
        await collection("Pending").updateOne(
          { _id: id },
          { $set: { completed: true, result }, $unset: { account: "" } },
          { session },
        );
        await outbox.enqueue(
          `welcome:${id}`,
          {
            to: school.email,
            ...brandedEmail(
              "Your school is ready",
              [
                trial
                  ? "Your email is verified and your seven-day trial has started."
                  : "Your email is verified. Sign in and activate the license supplied by the platform owner.",
                `Your permanent school code is ${school.schoolCode}.`,
              ],
              {
                label: "Sign in",
                url: `${config.FRONTEND_ORIGIN}/school-login?school=${school._id}`,
              },
            ),
          },
          {
            kind: "welcome",
            schoolCode: school.schoolCode,
            userId: String(userId),
          },
          session,
        );
      });
    } finally {
      await session.endSession();
    }
    return result;
  }
  // A verified registration can retry provisioning without consuming its code twice.
  router.post("/complete", async (req, res) => {
    const { registrationId, challengeId, code } = registrationProof.parse(
      req.body,
    );
    const challenge = await collection("Challenges").findOne({
      _id: challengeId,
      schoolCode: registrationId,
      purpose: "registration",
      used: true,
    });
    if (
      !challenge ||
      challenge.codeHash !== verification.proof(challengeId + code)
    )
      fail(403, "Verification is required.");
    res.json(await completeRegistration(registrationId));
  });
  return router;
}
