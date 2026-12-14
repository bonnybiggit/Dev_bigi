import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { fail } from "./schoolConfiguration.js";
import {
  DAY,
  packageInput,
  schoolCodeInput,
  signLicense,
  verifyLicense,
  licenseStatus,
} from "./licenseProtocol.js";
const issueInput = z
  .object({
    schoolCode: schoolCodeInput,
    schoolName: z.string().trim().min(1).max(160),
    installationId: z.uuid(),
    packageId: packageInput.shape.id,
    kind: z.enum(["trial", "subscription", "renewal", "transfer"]),
    trialPeriod: z.enum(["days", "term"]).default("days"),
    term: z.string().trim().min(1).max(120),
    startsAt: z.iso.datetime().optional(),
    expiresAt: z.iso.datetime().optional(),
    reason: z.string().trim().min(3).max(500),
  })
  .strict();
export class LicenseService {
  constructor(config, { db, now = () => new Date() } = {}) {
    Object.assign(this, { config, database: db, now });
  }
  get db() {
    return this.database || mongoose.connection.db;
  }
  get enabled() {
    return ["issuer", "verifier"].includes(this.config.LICENSE_MODE);
  }
  table(name) {
    return this.db.collection("_license" + name);
  }
  owner(actor) {
    if (
      this.config.DESKTOP_MODE === true ||
      this.config.LICENSE_MODE !== "issuer" ||
      actor.role !== "super_admin" ||
      String(actor._id) !== this.config.LICENSE_OWNER_ID
    )
      fail(
        403,
        "Only the configured platform owner may manage packages and issue licenses.",
      );
  }
  async packages() {
    return this.table("Packages")
      .find({}, { projection: { _id: 0 } })
      .sort({ id: 1 })
      .toArray();
  }
  async savePackage(input, actor) {
    this.owner(actor);
    const plan = packageInput.parse(input);
    await this.table("Packages").replaceOne({ _id: plan.id }, plan, {
      upsert: true,
    });
    await this.audit(actor, "package_configured", { packageId: plan.id });
    return plan;
  }
  async audit(actor, action, details, session) {
    await this.table("Audit").insertOne(
      { actorId: String(actor._id), action, ...details, at: this.now() },
      { session },
    );
  }
  async issue(input, actor, { session: externalSession } = {}) {
    this.owner(actor);
    const p = issueInput.parse(input);
    const client = this.db.client || mongoose.connection.getClient(),
      session = externalSession || client.startSession();
    let result;
    try {
      const issueLicense = async () => {
        const ledger = this.table("Issuer"),
          current = await ledger.findOne({ _id: p.schoolCode }, { session });
        const plan = await this.table("Packages").findOne(
          { id: p.packageId, enabled: true },
          { session, projection: { _id: 0 } },
        );
        if (!plan) fail(400, "Choose an enabled license package.");
        const previous = current?.payload,
          now = this.now();
        const pilotExtension =
          p.kind === "trial" &&
          p.trialPeriod === "term" &&
          previous?.kind === "trial";
        if (
          ["trial", "subscription"].includes(p.kind) &&
          previous &&
          !pilotExtension
        )
          fail(409, "This school already has a license. Renew or transfer it.");
        if (["renewal", "transfer"].includes(p.kind) && !previous)
          fail(409, "Issue an initial license before renewal or transfer.");
        let startsAt,
          expiresAt,
          amountMinor = plan.priceMinor,
          selectedPlan = plan;
        if (p.kind === "trial") {
          if (p.trialPeriod === "term") {
            if (
              !p.startsAt ||
              !p.expiresAt ||
              +new Date(p.expiresAt) <= +new Date(p.startsAt) ||
              +new Date(p.expiresAt) - +new Date(p.startsAt) > 366 * DAY ||
              +new Date(p.expiresAt) <= +now
            )
              fail(
                400,
                "Choose valid pilot term dates ending in the future, at most 366 days apart.",
              );
            if (
              previous &&
              (previous.installationId !== p.installationId ||
                +new Date(p.expiresAt) <= +new Date(previous.expiresAt))
            )
              fail(
                400,
                "A pilot extension must retain its installation and extend the expiry.",
              );
            startsAt = previous ? previous.startsAt : p.startsAt;
            expiresAt = p.expiresAt;
            if (+new Date(expiresAt) - +new Date(startsAt) > 366 * DAY)
              fail(
                400,
                "A pilot, including extensions, cannot exceed one term of at most 366 days.",
              );
          } else {
            if (!plan.trialDays)
              fail(400, "This package does not offer a trial.");
            startsAt = now.toISOString();
            expiresAt = new Date(+now + plan.trialDays * DAY).toISOString();
          }
          amountMinor = 0;
        } else if (p.kind === "transfer") {
          if (p.installationId === previous.installationId)
            fail(400, "Transfer requires a different installation.");
          if (+new Date(previous.expiresAt) <= +now)
            fail(409, "Renew the expired license before transferring it.");
          startsAt = previous.startsAt;
          expiresAt = previous.expiresAt;
          selectedPlan = previous.package;
          amountMinor = 0;
        } else {
          if (
            !p.startsAt ||
            !p.expiresAt ||
            +new Date(p.expiresAt) <= +new Date(p.startsAt) ||
            +new Date(p.expiresAt) - +new Date(p.startsAt) > 366 * DAY ||
            +new Date(p.expiresAt) <= +now
          )
            fail(
              400,
              "Choose a valid term period of at most 366 days ending in the future.",
            );
          startsAt = p.startsAt;
          expiresAt = p.expiresAt;
          if (p.kind === "renewal") {
            if (p.installationId !== previous.installationId)
              fail(400, "Use a transfer to change installations.");
            if (
              +new Date(expiresAt) <= +new Date(previous.expiresAt) ||
              +new Date(p.startsAt) >
                Math.max(+new Date(previous.expiresAt), +now)
            )
              fail(
                400,
                "Renewal must extend the current expiry without a future gap.",
              );
            startsAt =
              +new Date(previous.expiresAt) + 7 * DAY > +now
                ? previous.startsAt
                : p.startsAt;
          }
        }
        const payload = {
          version: 1,
          licenseId: randomUUID(),
          serial: (current?.serial || 0) + 1,
          schoolCode: p.schoolCode,
          schoolName: p.schoolName,
          installationId: p.installationId,
          kind: p.kind,
          package: selectedPlan,
          term: p.kind === "transfer" ? previous.term : p.term,
          amountMinor,
          issuedAt: now.toISOString(),
          startsAt,
          expiresAt,
          previousLicenseId: previous?.licenseId || null,
          previousInstallationId:
            p.kind === "transfer" ? previous.installationId : null,
        };
        result = await this.recordIssued(
          payload,
          actor,
          p.reason,
          session,
          current?.trialUsed || p.kind === "trial",
        );
      };
      if (externalSession) await issueLicense();
      else await session.withTransaction(issueLicense);
    } finally {
      if (!externalSession) await session.endSession();
    }
    return result;
  }
  decode(token) {
    try {
      return verifyLicense(token, this.config.LICENSE_PUBLIC_KEY);
    } catch {
      fail(400, "License signature or format is invalid.");
    }
  }
  async recordIssued(payload, actor, reason, session, trialUsed) {
    const token = signLicense(payload, this.config.LICENSE_PRIVATE_KEY);
    await this.table("Issuer").replaceOne(
      { _id: payload.schoolCode },
      { _id: payload.schoolCode, serial: payload.serial, payload, trialUsed },
      { upsert: true, session },
    );
    await this.table("Issued").insertOne(
      {
        _id: payload.licenseId,
        payload,
        token,
        issuedBy: String(actor._id),
        reason,
      },
      { session },
    );
    await this.audit(
      actor,
      "license_" + payload.kind,
      { schoolCode: payload.schoolCode, licenseId: payload.licenseId, reason },
      session,
    );
    return { payload, token };
  }
  async provisionSelfServiceTrial(
    school,
    session,
    installationId = this.config.LICENSE_INSTALLATION_ID,
  ) {
    if (this.config.DESKTOP_MODE === true)
      fail(403, "Customer desktops cannot issue trial licenses.");
    if (
      this.config.SELF_REGISTRATION_ENABLED !== true ||
      this.config.LICENSE_MODE !== "issuer"
    )
      fail(403, "Automatic trial policy is disabled.");
    const owner = await this.db.collection("users").findOne(
      {
        _id: new mongoose.Types.ObjectId(this.config.LICENSE_OWNER_ID),
        role: "super_admin",
        isActive: true,
        mustChangePassword: false,
      },
      { session },
    );
    if (!owner) fail(409, "The configured platform owner is unavailable.");
    const plan = await this.table("Packages").findOne(
      { _id: this.config.SELF_REGISTRATION_PACKAGE_ID, enabled: true },
      { session, projection: { _id: 0 } },
    );
    if (!plan) fail(409, "The self-registration package is unavailable.");
    if (
      await this.table("Issuer").findOne(
        { _id: school.schoolCode },
        { session },
      )
    )
      fail(409, "This school already has a license.");
    const now = this.now(),
      payload = {
        version: 1,
        licenseId: randomUUID(),
        serial: 1,
        schoolCode: school.schoolCode,
        schoolName: school.name,
        installationId,
        kind: "trial",
        package: { ...plan, trialDays: 7 },
        term: "Self-service seven-day trial",
        amountMinor: 0,
        issuedAt: now.toISOString(),
        startsAt: now.toISOString(),
        expiresAt: new Date(+now + 7 * DAY).toISOString(),
        previousLicenseId: null,
        previousInstallationId: null,
      };
    const result = await this.recordIssued(
      payload,
      owner,
      "Owner-enabled automatic seven-day registration policy",
      session,
      true,
    );
    if (installationId === this.config.LICENSE_INSTALLATION_ID)
      await this.table("Installed").insertOne(
        {
          _id: `${installationId}:${school.schoolCode}`,
          serial: 1,
          token: result.token,
          retired: false,
          importedAt: now,
        },
        { session },
      );
    return result;
  }
  async install(token, schoolCode, actor) {
    if (!this.enabled) fail(409, "Offline licensing is not configured.");
    const payload = this.decode(token);
    if (payload.schoolCode !== schoolCode)
      fail(403, "License belongs to a different school.");
    const installationId = this.config.LICENSE_INSTALLATION_ID;
    const retiring =
      payload.kind === "transfer" &&
      payload.previousInstallationId === installationId;
    if (!retiring && payload.installationId !== installationId)
      fail(403, "License belongs to a different installation.");
    if (+new Date(payload.issuedAt) > +this.now() + 300000)
      fail(
        400,
        "License issue time is in the future. Check the installation clock.",
      );
    const id = `${installationId}:${schoolCode}`,
      collection = this.table("Installed");
    // Monotonic sequence prevents importing an older license after renewal or transfer.
    const current = await collection.findOne({ _id: id });
    if (
      current?.serial > payload.serial ||
      (current?.serial === payload.serial && current.token !== token)
    )
      fail(409, "An equal or newer license has already been installed.");
    if (current?.token === token) return this.status(schoolCode);
    try {
      const changed = await collection.updateOne(
        {
          _id: id,
          ...(current
            ? { serial: current.serial }
            : { serial: { $exists: false } }),
        },
        {
          $set: {
            serial: payload.serial,
            token,
            retired: retiring,
            importedAt: this.now(),
          },
        },
        { upsert: !current },
      );
      if (!changed.modifiedCount && !changed.upsertedCount)
        fail(409, "License changed concurrently. Refresh and retry.");
    } catch (e) {
      if (e.code === 11000)
        fail(409, "License changed concurrently. Refresh and retry.");
      throw e;
    }
    await this.audit(
      actor,
      retiring ? "installation_retired" : "license_imported",
      { schoolCode, licenseId: payload.licenseId },
    );
    return this.status(schoolCode);
  }
  async status(schoolCode) {
    if (!this.enabled)
      return { state: "unmanaged", readOnly: false, reminder: null };
    const now = this.now(),
      installationId = this.config.LICENSE_INSTALLATION_ID;
    const clock = await this.table("Clock").findOneAndUpdate(
      { _id: installationId },
      { $max: { highWater: now } },
      { upsert: true, returnDocument: "after" },
    );
    const base = { installationId, schoolCode };
    if (+clock.highWater > +now + 300000)
      return {
        ...base,
        state: "clock_error",
        readOnly: true,
        reminder:
          "Installation clock moved backwards. Correct the clock to restore licensed access.",
      };
    const row = await this.table("Installed").findOne({
      _id: `${installationId}:${schoolCode}`,
    });
    if (!row)
      return {
        ...base,
        state: "unlicensed",
        readOnly: true,
        reminder:
          "Import a signed school license. Backups and exports remain available.",
      };
    let payload;
    try {
      payload = verifyLicense(row.token, this.config.LICENSE_PUBLIC_KEY);
    } catch {
      return {
        ...base,
        state: "invalid",
        readOnly: true,
        reminder:
          "Installed license verification failed. Import a valid signed license.",
      };
    }
    if (
      payload.schoolCode !== schoolCode ||
      payload.serial !== row.serial ||
      (payload.installationId !== installationId &&
        !(row.retired && payload.previousInstallationId === installationId))
    )
      return {
        ...base,
        state: "invalid",
        readOnly: true,
        reminder: "License school or installation identity does not match.",
      };
    if (row.retired)
      return {
        ...base,
        state: "transferred",
        readOnly: true,
        reminder:
          "This school license was transferred. Backups and exports remain available.",
      };
    return { ...base, ...licenseStatus(payload, now), license: payload };
  }
  async writable(schoolCode) {
    const status = await this.status(schoolCode);
    if (status.readOnly)
      fail(
        403,
        status.reminder || "School license is read-only.",
        "LICENSE_READ_ONLY",
      );
  }
  async prepareRecovery(target, actor) {
    if (!this.enabled) return;
    const schools = await target
      .collection("schools")
      .find({}, { projection: { schoolCode: 1 } })
      .toArray();
    for (const school of schools)
      await this.writable(schoolCodeInput.parse(school.schoolCode));
    // A full database restore must not roll back locally imported licenses or the clock watermark.
    const installationId = this.config.LICENSE_INSTALLATION_ID;
    const scope = { _id: { $regex: `^${installationId}:` } };
    const session = this.db.client.startSession();
    try {
      await session.withTransaction(async () => {
        const installed = await this.table("Installed")
          .find(scope, { session })
          .toArray();
        const clock = await this.table("Clock").findOne(
          { _id: installationId },
          { session },
        );
        await target
          .collection("_licenseInstalled")
          .deleteMany(scope, { session });
        if (installed.length)
          await target
            .collection("_licenseInstalled")
            .insertMany(installed, { session });
        if (clock)
          await target
            .collection("_licenseClock")
            .replaceOne({ _id: installationId }, clock, {
              upsert: true,
              session,
            });
        await this.audit(
          actor,
          "recovery_license_state_preserved",
          { database: target.databaseName },
          session,
        );
      });
    } finally {
      await session.endSession();
    }
  }
}

// The allowlist keeps data-portability operations available without permitting live restore.
export function licenseWriteExempt(req) {
  const path = req.originalUrl.split("?")[0].replace(/\/$/, "");
  return (
    ["GET", "HEAD", "OPTIONS"].includes(req.method) ||
    /^\/api\/auth\/(?:logout|change-password)$/.test(path) ||
    path === "/api/notifications/read" ||
    ["/api/licenses/import", "/api/licenses/activate"].includes(path) ||
    (req.method === "POST" &&
      /^\/api\/school\/documents\/[a-f0-9]{24}\/prepare-print$/.test(path)) ||
    (req.method === "POST" &&
      /^\/api\/school-backups\/(?:[a-f0-9]{24}|replacement)(?:\/upload|\/[a-f0-9-]{36}\/(?:download|inspect|stage))?$/.test(
        path,
      )) ||
    (req.method === "POST" &&
      /^\/api\/cloud-backups\/owner\/(?:status|upload)$/.test(path))
  );
}
export async function enforceSchoolLicense(
  config,
  req,
  db = mongoose.connection.db,
) {
  if (
    !["issuer", "verifier"].includes(config.LICENSE_MODE) ||
    licenseWriteExempt(req)
  )
    return;
  const path = req.originalUrl.split("?")[0];
  let school = req.school;
  if (!school && req.user.role === "super_admin") {
    const match = decodeURIComponent(path).match(
      /^\/api\/schools\/([a-f0-9]{24})(?:\/|$)/i,
    );
    if (match)
      school = await db
        .collection("schools")
        .findOne({ _id: new mongoose.Types.ObjectId(match[1]) });
  }
  if (school)
    await (
      req.app.locals.licenses || new LicenseService(config, { db })
    ).writable(school.schoolCode);
}
