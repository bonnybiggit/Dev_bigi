import { Router } from "express";
import { z } from "zod";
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
      limit: 120,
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
        { session: message.session },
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
        message.session,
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
  router.post(
    "/",
    rateLimit({
      windowMs: 600000,
      limit: 10,
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
    async (req, res) => {
      const value = input.parse(req.body);
      await verification.throttle(
        `email:${verification.proof(value.account.email)}`,
      );
      if (await User.exists({ email: value.account.email }))
        fail(
          409,
          "This email is already registered. Use a different email for your school administrator, or sign in with the existing account. Keep your platform owner account separate.",
          "REGISTRATION_EMAIL_IN_USE",
        );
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
      const challenge = await issueChallenge(registrationId);
      res.status(202).json({ registrationId, ...challenge });
    },
  );
  const challengeInput = z
    .object({
      registrationId: z.uuid(),
      challengeId: z.uuid(),
      email: z
        .email()
        .max(254)
        .transform((value) => value.toLowerCase())
        .optional(),
      details: input.optional(),
    })
    .strict();
  async function issueChallenge(registrationId, previousId, email, details) {
    const account = details
      ? {
          name: details.account.name,
          email: details.account.email,
          passwordHash: await bcrypt.hash(details.account.password, 12),
        }
      : null;
    const session = await mongoose.startSession();
    let challenge;
    try {
      await session.withTransaction(async () => {
        const pending = await collection("Pending").findOne(
          {
            _id: registrationId,
            expiresAt: { $gt: new Date() },
            completed: { $ne: true },
            verifiedAt: { $exists: false },
            ...(previousId ? { lastChallengeId: previousId } : {}),
          },
          { session },
        );
        if (!pending)
          fail(
            403,
            "Registration is invalid or expired. Return to your details and request a new code.",
          );
        if (pending.retryAt && +pending.retryAt > Date.now())
          fail(
            429,
            "Please wait one minute before requesting another verification code.",
          );
        if (
          details?.installationId &&
          details.installationId !== pending.installationId
        )
          fail(403, "Registration belongs to a different installation.");
        const recipient = account?.email || email || pending.account.email;
        if (await User.exists({ email: recipient }).session(session))
          fail(
            409,
            "This email is already registered. Use a different email for your school administrator, or sign in with the existing account. Keep your platform owner account separate.",
            "REGISTRATION_EMAIL_IN_USE",
          );
        await collection("Challenges").updateMany(
          { schoolCode: registrationId, purpose: "registration" },
          { $set: { used: true } },
          { session },
        );
        await collection("Pending").updateOne(
          { _id: registrationId },
          {
            $set: {
              ...(account
                ? {
                    account,
                    school: details.school,
                    licenseChoice: details.licenseChoice,
                  }
                : { "account.email": recipient }),
              retryAt: new Date(Date.now() + 60000),
              expiresAt: new Date(Date.now() + 600000),
            },
          },
          { session },
        );
        challenge = await verification.challenge(
          registrationId,
          recipient,
          "registration",
          undefined,
          session,
        );
      });
    } finally {
      await session.endSession();
    }
    return challenge;
  }
  router.post("/challenge", async (req, res) => {
    const value = challengeInput.parse(req.body);
    await verification.throttle(`registration:${value.registrationId}`);
    const email = value.details?.account.email || value.email;
    if (email)
      await verification.throttle(`email:${verification.proof(email)}`);
    res.status(202).json({
      registrationId: value.registrationId,
      ...(await issueChallenge(
        value.registrationId,
        value.challengeId,
        value.email,
        value.details,
      )),
    });
  });
  router.post("/status", async (req, res) => {
    const value = challengeInput
      .omit({ email: true, details: true })
      .parse(req.body);
    const pending = await collection("Pending").findOne({
      _id: value.registrationId,
      lastChallengeId: value.challengeId,
      expiresAt: { $gt: new Date() },
    });
    if (!pending || pending.completed)
      fail(
        403,
        "Registration is invalid or expired. Return to your details and request a new code.",
      );
    const job = await outbox.jobs.findOne({
      registrationId: value.registrationId,
      challengeId: value.challengeId,
      kind: "otp",
    });
    res.json({
      email: pending.account.email,
      retryAfterSeconds:
        Math.max(0, Math.ceil((+pending.retryAt - Date.now()) / 1000)) || 0,
      delivery:
        job?.status === "sent"
          ? "sent"
          : job?.status === "failed" || job?.status === "cancelled"
            ? "failed"
            : job?.lastError
              ? "delayed"
              : "queued",
    });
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
    const marked = await collection("Pending").updateOne(
      {
        _id: registrationId,
        lastChallengeId: challengeId,
        verifiedAt: { $exists: false },
        expiresAt: { $gt: new Date() },
      },
      { $set: { verifiedAt: new Date() } },
    );
    if (!marked.modifiedCount)
      fail(
        403,
        "Use the latest verification code sent to your current email address.",
      );
    res.json(await completeRegistration(registrationId, challengeId));
  });
  async function completeRegistration(id, challengeId) {
    const session = await mongoose.startSession();
    let result;
    try {
      await session.withTransaction(async () => {
        const pending = await collection("Pending").findOne(
          {
            _id: id,
            lastChallengeId: challengeId,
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
    res.json(await completeRegistration(registrationId, challengeId));
  });
  return router;
}
