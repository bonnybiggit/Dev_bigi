import mongoose from "mongoose";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { sendEmail, brandedEmail } from "./email.js";
import { DAY, GRACE } from "./licenseProtocol.js";
export class EmailOutbox {
  constructor(config, { db, mail = sendEmail, now = () => new Date() } = {}) {
    Object.assign(this, { config, database: db, mail, now });
  }
  get db() {
    return this.database || mongoose.connection.db;
  }
  get jobs() {
    return this.db.collection("_emailOutbox");
  }
  async ready() {
    this.index ||= this.jobs.createIndex({ status: 1, nextAttemptAt: 1 });
    await this.index;
  }
  key() {
    return createHash("sha256")
      .update(this.config.REGISTRATION_OTP_SECRET)
      .digest();
  }
  async enqueue(key, message, metadata = {}, session) {
    const id = createHash("sha256").update(key).digest("hex"),
      iv = randomBytes(12),
      requestId = randomUUID();
    const cipher = createCipheriv("aes-256-gcm", this.key(), iv);
    cipher.setAAD(Buffer.from(id + requestId));
    const data = Buffer.concat([
      cipher.update(JSON.stringify(message), "utf8"),
      cipher.final(),
    ]);
    await this.jobs.updateOne(
      { _id: id },
      {
        $setOnInsert: {
          ...metadata,
          requestId,
          status: "pending",
          attempts: 0,
          nextAttemptAt: this.now(),
          createdAt: this.now(),
          sealed: {
            iv: iv.toString("hex"),
            tag: cipher.getAuthTag().toString("hex"),
            data: data.toString("base64"),
          },
        },
      },
      { upsert: true, session },
    );
    return id;
  }
  open(row) {
    const cipher = createDecipheriv(
      "aes-256-gcm",
      this.key(),
      Buffer.from(row.sealed.iv, "hex"),
    );
    cipher.setAAD(Buffer.from(row._id + row.requestId));
    cipher.setAuthTag(Buffer.from(row.sealed.tag, "hex"));
    return JSON.parse(
      Buffer.concat([
        cipher.update(Buffer.from(row.sealed.data, "base64")),
        cipher.final(),
      ]).toString("utf8"),
    );
  }
  async eligible(row, message) {
    if (row.expiresAt && +row.expiresAt <= +this.now()) return false;
    if (row.kind === "otp") {
      const pending = await this.db
        .collection("_registrationPending")
        .findOne({
          _id: row.registrationId,
          lastChallengeId: row.challengeId,
          expiresAt: { $gt: this.now() },
          verifiedAt: { $exists: false },
          completed: { $ne: true },
        });
      return Boolean(pending);
    }
    if (row.licenseId) {
      const ledger = await this.db
        .collection("_licenseIssuer")
        .findOne({ _id: row.schoolCode, "payload.licenseId": row.licenseId });
      if (!ledger) return false;
    }
    const school = await this.db
      .collection("schools")
      .findOne({ schoolCode: row.schoolCode, status: "active" });
    const user =
      school &&
      (await this.db
        .collection("users")
        .findOne({
          _id: school.backupOwnerId,
          schoolId: school._id,
          role: "school_admin",
          isActive: true,
        }));
    return Boolean(
      user && String(user._id) === row.userId && user.email === message.to,
    );
  }
  async deliver(limit = 10) {
    if (this.config.EMAIL_NOTIFICATIONS_ENABLED !== true) return;
    await this.ready();
    for (let n = 0; n < limit; n++) {
      const leaseId = randomUUID(),
        now = this.now();
      const row = await this.jobs.findOneAndUpdate(
        {
          $or: [
            { status: "pending", nextAttemptAt: { $lte: now } },
            { status: "processing", leaseUntil: { $lte: now } },
          ],
        },
        {
          $set: {
            status: "processing",
            leaseId,
            leaseUntil: new Date(+now + 120000),
          },
          $inc: { attempts: 1 },
        },
        { sort: { nextAttemptAt: 1 }, returnDocument: "after" },
      );
      if (!row) return;
      try {
        const message = this.open(row);
        if (!(await this.eligible(row, message))) {
          await this.jobs.updateOne(
            { _id: row._id, leaseId },
            {
              $set: { status: "cancelled" },
              $unset: { sealed: "", leaseId: "", leaseUntil: "" },
            },
          );
          continue;
        }
        await this.mail(this.config, { ...message, requestId: row.requestId });
        await this.jobs.updateOne(
          { _id: row._id, leaseId },
          {
            $set: { status: "sent", sentAt: this.now() },
            $unset: { sealed: "", leaseId: "", leaseUntil: "", lastError: "" },
          },
        );
      } catch (error) {
        await this.jobs.updateOne(
          { _id: row._id, leaseId },
          {
            $set: {
              status: row.attempts >= 8 ? "failed" : "pending",
              lastError: "Email delivery was unavailable.",
              lastAdapterStatus: Number.isInteger(error.status)
                ? error.status
                : null,
              lastErrorCode:
                error.status === 401
                  ? "adapter_authentication_failed"
                  : error.providerCode === "EMAIL_PROVIDER_REJECTED"
                    ? "provider_rejected"
                    : "delivery_unavailable",
              nextAttemptAt: new Date(
                +this.now() + Math.min(1800000, 30000 * 2 ** row.attempts),
              ),
            },
            $unset: { leaseId: "", leaseUntil: "" },
          },
        );
      }
    }
  }
  async queueRenewals() {
    if (
      this.config.EMAIL_NOTIFICATIONS_ENABLED !== true ||
      this.config.LICENSE_MODE !== "issuer"
    )
      return;
    for await (const row of this.db.collection("_licenseIssuer").find({})) {
      const payload = row.payload;
      if (!payload) continue;
      const school = await this.db
        .collection("schools")
        .findOne({ schoolCode: payload.schoolCode, status: "active" });
      const user =
        school &&
        (await this.db
          .collection("users")
          .findOne({
            _id: school.backupOwnerId,
            schoolId: school._id,
            role: "school_admin",
            isActive: true,
          }));
      if (!user?.email) continue;
      const remaining = +new Date(payload.expiresAt) - +this.now();
      const automatic = payload.term === "Self-service seven-day trial";
      const milestone =
        remaining <= -GRACE
          ? "readonly"
          : remaining <= 0
            ? "expired"
            : remaining <= DAY
              ? "due1"
              : remaining <= 3 * DAY
                ? "due3"
                : !automatic && remaining <= 7 * DAY
                  ? "due7"
                  : !automatic && remaining <= 30 * DAY
                    ? "due30"
                    : null;
      const stages = [
        ...(milestone ? [milestone] : []),
        ...(payload.kind === "renewal" &&
        +this.now() - +new Date(payload.issuedAt) <= 7 * DAY
          ? ["renewed"]
          : []),
      ];
      for (const stage of stages) {
        const when = new Date(payload.expiresAt).toLocaleString("en-GB", {
          timeZone: "Africa/Lagos",
        });
        const subject =
          stage === "renewed"
            ? "Subscription renewed"
            : stage === "readonly"
              ? "Read-only access: renewal needed"
              : stage === "expired"
                ? "License expired: grace period started"
                : "Trial / subscription renewal reminder";
        const paragraphs = [
          `Hello ${user.name},`,
          `${school.name}: ${payload.term}.`,
          stage === "renewed"
            ? `Your renewed license expires on ${when} WAT.`
            : stage === "readonly"
              ? "The seven-day grace period has ended. School records are read-only; backups and exports remain available."
              : `Your ${payload.kind === "trial" ? "trial" : "subscription"} expires on ${when} WAT. ${remaining > 0 ? Math.ceil(remaining / DAY) + " day(s) remain." : "The existing seven-day grace period applies."}`,
          "Contact the platform owner to approve a termly renewal. No payment or renewal occurs automatically.",
        ];
        const recipient = createHash("sha256").update(user.email).digest("hex");
        await this.enqueue(
          `license:${payload.licenseId}:${stage}:${user._id}:${recipient}`,
          {
            to: user.email,
            ...brandedEmail(subject, paragraphs, {
              label: "School sign in",
              url: `${this.config.FRONTEND_ORIGIN}/school-login?school=${school._id}`,
            }),
          },
          {
            kind: "renewal",
            schoolCode: payload.schoolCode,
            licenseId: payload.licenseId,
            userId: String(user._id),
            expiresAt: new Date(+this.now() + 7 * DAY),
          },
        );
      }
    }
  }
  async tick() {
    if (this.running) return this.running;
    this.running = (async () => {
      await this.queueRenewals();
      await this.deliver();
    })().finally(() => {
      this.running = null;
    });
    return this.running;
  }
  start() {
    if (this.config.EMAIL_NOTIFICATIONS_ENABLED !== true)
      return () => Promise.resolve();
    const run = () =>
      this.tick().catch(() =>
        console.error(
          "Email notifications are unavailable; pending messages were retained.",
        ),
      );
    run();
    const timer = setInterval(run, 60000);
    timer.unref();
    return () => {
      clearInterval(timer);
      return this.running?.catch(() => {});
    };
  }
}
