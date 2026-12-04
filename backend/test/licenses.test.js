import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import mongoose from "mongoose";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import request from "supertest";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { transform } from "esbuild";
import { createApp } from "../src/app.js";
import { School, newSchoolCode } from "../src/models/School.js";
import { User } from "../src/models/User.js";
import { initializeDatabase } from "../src/initializeDatabase.js";
import {
  LicenseService,
  enforceSchoolLicense,
  licenseWriteExempt,
} from "../src/services/licenses.js";
import {
  DAY,
  GRACE,
  readLicenseConfig,
  signLicense,
  verifyLicense,
  licenseStatus,
} from "../src/services/licenseProtocol.js";
import { TenantBackupService } from "../src/services/tenantBackups.js";
import { installationId } from "../../desktop/licensing.cjs";
const keys = generateKeyPairSync("ed25519"),
  privateKey = keys.privateKey.export({ format: "pem", type: "pkcs8" }),
  publicKey = keys.publicKey.export({ format: "pem", type: "spki" });
const password = "License-owner-password-2026!",
  passphrase = "License-expiry-backup-recovery-key!";
const plan = {
  id: "standard",
  name: "Standard",
  description: "School term subscription",
  currency: "NGN",
  priceMinor: 4500000,
  trialDays: 14,
  enabled: true,
};
let mongo,
  folder,
  clock,
  owner,
  otherPlatform,
  schoolOwner,
  ordinary,
  school,
  otherSchool,
  config,
  issuerConfig,
  issuer,
  verifier,
  tenant,
  app,
  ownerApp,
  initial,
  renewed;
const cookie = (user) =>
  `dev_bigi_session=${jwt.sign({ version: user.sessionVersion || 0 }, config.JWT_SECRET, { subject: String(user._id), issuer: "dev-bigi", audience: "dev-bigi-web", expiresIn: "1h" })}`;
const call = (
  target,
  user,
  method,
  url,
  body,
  origin = config.FRONTEND_ORIGIN,
) => {
  const client = request(target);
  return client[method]("/api" + url)
    .set("Origin", origin)
    .set("Cookie", cookie(user))
    .send(body);
};
const issueInput = (changes = {}) => ({
  schoolCode: school.schoolCode,
  schoolName: school.name,
  installationId: config.LICENSE_INSTALLATION_ID,
  packageId: plan.id,
  kind: "subscription",
  term: "2026/2027 First Term",
  startsAt: new Date(+clock - DAY).toISOString(),
  expiresAt: new Date(+clock + 20 * DAY).toISOString(),
  reason: "Recorded school term payment",
  ...changes,
});
before(
  async () => {
    mongo = await MongoMemoryReplSet.create({
      replSet: { count: 1 },
      instanceOpts: [{ launchTimeout: 60000 }],
    });
    await mongoose.connect(mongo.getUri("milestone18_school_test"));
    await initializeDatabase();
    folder = await fs.mkdtemp(
      path.join(os.tmpdir(), "school-license-focused-"),
    );
    clock = new Date("2026-12-02T10:00:00Z");
    const hash = await bcrypt.hash(password, 4);
    owner = await User.create({
      name: "Platform Owner",
      email: "owner@license.test",
      role: "super_admin",
      passwordHash: hash,
    });
    otherPlatform = await User.create({
      name: "Other Platform",
      email: "other-platform@license.test",
      role: "super_admin",
      passwordHash: hash,
    });
    school = await School.create({
      name: "Licensed School",
      city: "Lagos",
      country: "Nigeria",
      schoolType: "Primary",
      createdBy: owner._id,
    });
    otherSchool = await School.create({
      name: "Neighbour School",
      city: "Lagos",
      country: "Nigeria",
      schoolType: "Primary",
      createdBy: owner._id,
    });
    schoolOwner = await User.create({
      name: "School Owner",
      email: "school-owner@license.test",
      role: "school_admin",
      schoolId: school._id,
      passwordHash: hash,
    });
    ordinary = await User.create({
      name: "Other Administrator",
      email: "ordinary@license.test",
      role: "school_admin",
      schoolId: school._id,
      passwordHash: hash,
    });
    await School.updateOne(
      { _id: school._id },
      { $set: { backupOwnerId: schoolOwner._id } },
    );
    school.backupOwnerId = schoolOwner._id;
    config = {
      NODE_ENV: "test",
      FRONTEND_ORIGIN: "http://localhost:5173",
      JWT_SECRET: "milestone18-focused-jwt-secret-at-least-32",
      LICENSE_MODE: "verifier",
      LICENSE_PUBLIC_KEY: publicKey,
      LICENSE_INSTALLATION_ID: randomUUID(),
      DESKTOP_MODE: true,
    };
    issuerConfig = {
      ...config,
      DESKTOP_MODE: false,
      LICENSE_MODE: "issuer",
      LICENSE_OWNER_ID: String(owner._id),
      LICENSE_PRIVATE_KEY: privateKey,
    };
    issuer = new LicenseService(issuerConfig, {
      db: mongoose.connection.getClient().db("milestone18_issuer_test"),
      now: () => clock,
    });
    verifier = new LicenseService(config, { now: () => clock });
    tenant = new TenantBackupService(config, {
      licenses: verifier,
      folder: path.join(folder, "archives"),
    });
    app = createApp(config, { licenses: verifier, tenantBackups: tenant });
    ownerApp = createApp(issuerConfig, { licenses: issuer });
  },
  { timeout: 120000 },
);
after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
  if (folder) await fs.rm(folder, { recursive: true, force: true });
});

test("configuration defaults off, accepts Ed25519 verification only, refuses signing secrets on school machines", () => {
  assert.deepEqual(readLicenseConfig({ LICENSE_PRIVATE_KEY: "incomplete" }), {
    LICENSE_MODE: "off",
  });
  const env = {
    LICENSE_MODE: "verifier",
    LICENSE_PUBLIC_KEY: publicKey.replace(/\n/g, "\\n"),
    LICENSE_INSTALLATION_ID: config.LICENSE_INSTALLATION_ID,
  };
  assert.equal(readLicenseConfig(env).LICENSE_PUBLIC_KEY, publicKey);
  assert.throws(
    () => readLicenseConfig({ ...env, LICENSE_PRIVATE_KEY: privateKey }),
    /must not contain/,
  );
  assert.throws(() =>
    readLicenseConfig({ ...env, LICENSE_INSTALLATION_ID: "arbitrary" }),
  );
  assert.equal(
    readLicenseConfig({
      ...env,
      LICENSE_MODE: "issuer",
      LICENSE_PRIVATE_KEY: privateKey,
      LICENSE_OWNER_ID: String(owner._id),
    }).LICENSE_OWNER_ID,
    String(owner._id),
  );
  const different = generateKeyPairSync("ed25519").privateKey.export({
    format: "pem",
    type: "pkcs8",
  });
  assert.throws(
    () =>
      readLicenseConfig({
        ...env,
        LICENSE_MODE: "issuer",
        LICENSE_PRIVATE_KEY: different,
      }),
    /does not match/,
  );
});
test("only the configured platform owner can configure packages or issue; reauthentication and Origin are required", async () => {
  for (const user of [otherPlatform, schoolOwner, ordinary]) {
    assert.equal(
      (await call(ownerApp, user, "get", "/licenses/packages")).status,
      403,
    );
    assert.equal(
      (
        await call(ownerApp, user, "post", "/licenses/issue", {
          currentPassword: password,
          license: issueInput(),
        })
      ).status,
      403,
    );
  }
  assert.equal(
    (
      await call(ownerApp, owner, "put", "/licenses/packages", {
        currentPassword: "wrong",
        package: plan,
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await call(
        ownerApp,
        owner,
        "put",
        "/licenses/packages",
        { currentPassword: password, package: plan },
        "https://foreign.test",
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await call(ownerApp, owner, "put", "/licenses/packages", {
        currentPassword: password,
        package: { ...plan, priceMinor: 1.1 },
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await call(ownerApp, owner, "put", "/licenses/packages", {
        currentPassword: password,
        package: plan,
      })
    ).status,
    200,
  );
  const status = await call(ownerApp, owner, "get", "/licenses/status");
  assert.equal(status.body.canIssue, true);
  assert.ok(!JSON.stringify(status.body).includes(privateKey));
});
test("term licenses sign immutable package/price snapshots and reject payload tampering or wrong public keys", async () => {
  const r = await call(ownerApp, owner, "post", "/licenses/issue", {
    currentPassword: password,
    license: issueInput(),
  });
  assert.equal(r.status, 201);
  initial = r.body;
  assert.equal(initial.payload.amountMinor, plan.priceMinor);
  assert.deepEqual(verifyLicense(initial.token, publicKey), initial.payload);
  const parts = initial.token.split(".");
  const altered = { ...initial.payload, schoolCode: otherSchool.schoolCode };
  parts[1] = Buffer.from(JSON.stringify(altered)).toString("base64url");
  assert.throws(() => verifyLicense(parts.join("."), publicKey), /signature/);
  assert.throws(
    () =>
      verifyLicense(initial.token, generateKeyPairSync("ed25519").publicKey),
    /signature/,
  );
  await issuer.savePackage(
    { ...plan, priceMinor: plan.priceMinor + 10000 },
    owner,
  );
  assert.equal(
    verifyLicense(initial.token, publicKey).package.priceMinor,
    plan.priceMinor,
  );
  await assert.rejects(
    issuer.issue(issueInput({ kind: "trial" }), owner),
    /already has a license/,
  );
});
test("verifiers fail closed without a license; import is school-owner scoped and bound to the school and installation", async () => {
  assert.equal((await verifier.status(school.schoolCode)).state, "unlicensed");
  const input = {
    token: initial.token,
    schoolCode: school.schoolCode,
    currentPassword: password,
  };
  assert.equal(
    (await call(app, ordinary, "post", "/licenses/import", input)).status,
    403,
  );
  assert.equal(
    (
      await call(app, schoolOwner, "post", "/licenses/import", {
        ...input,
        schoolCode: otherSchool.schoolCode,
      })
    ).status,
    403,
  );
  const other = new LicenseService({
    ...config,
    LICENSE_INSTALLATION_ID: randomUUID(),
  });
  await assert.rejects(
    other.install(initial.token, school.schoolCode, owner),
    /different installation/,
  );
  const response = await call(
    app,
    schoolOwner,
    "post",
    "/licenses/import",
    input,
  );
  assert.equal(response.status, 200);
  assert.equal(response.body.state, "active");
  assert.equal(response.body.readOnly, false);
  assert.equal((await verifier.status(otherSchool.schoolCode)).readOnly, true);
  assert.equal(
    (await verifier.install(initial.token, school.schoolCode, schoolOwner))
      .state,
    "active",
  );
});
test("expiry reminders and exact seven-day grace boundaries work offline for trials and subscriptions", () => {
  const end = +new Date(initial.payload.expiresAt);
  assert.equal(
    licenseStatus(initial.payload, new Date(end - 31 * DAY)).reminder,
    null,
  );
  assert.match(
    licenseStatus(initial.payload, new Date(end - DAY)).reminder,
    /1 day/,
  );
  assert.equal(
    licenseStatus(initial.payload, new Date(end - 1)).state,
    "active",
  );
  assert.equal(licenseStatus(initial.payload, new Date(end)).state, "grace");
  assert.equal(
    licenseStatus(initial.payload, new Date(end + GRACE - 1)).readOnly,
    false,
  );
  assert.equal(
    licenseStatus(initial.payload, new Date(end + GRACE)).readOnly,
    true,
  );
  assert.equal(
    licenseStatus({ ...initial.payload, kind: "trial" }, new Date(end - 1))
      .state,
    "trial",
  );
  assert.equal(
    licenseStatus(
      initial.payload,
      new Date(+new Date(initial.payload.startsAt) - 1),
    ).state,
    "pending",
  );
});
test("active and grace-period writes work; expired school writes fail while views, CSV exports and encrypted backups stay available", async () => {
  const change = (value) =>
    call(app, schoolOwner, "put", "/school/student-portal-settings", {
      enabled: value,
    });
  // Use a stable profile-independent configuration write.
  const active = await call(
    app,
    schoolOwner,
    "put",
    "/school/student-portal-settings",
    { enabled: true },
  );
  assert.equal(active.status, 200);
  clock = new Date(+new Date(initial.payload.expiresAt) + GRACE - 1);
  assert.equal(
    (
      await call(app, schoolOwner, "put", "/school/student-portal-settings", {
        enabled: false,
      })
    ).status,
    200,
  );
  clock = new Date(+clock + 1);
  const denied = await change(true);
  assert.equal(denied.status, 403);
  assert.equal(denied.body.code, "LICENSE_READ_ONLY");
  assert.equal(
    (await call(app, schoolOwner, "get", "/school/profile")).status,
    200,
  );
  assert.equal(
    (
      await call(
        app,
        schoolOwner,
        "get",
        "/school/reports/export.csv?kind=students",
      )
    ).status,
    200,
  );
  const backup = await call(
    app,
    schoolOwner,
    "post",
    `/school-backups/${school._id}`,
    { currentPassword: password, passphrase },
  );
  assert.equal(backup.status, 201);
  const id = backup.body.backup.id;
  assert.equal(
    (
      await call(
        app,
        schoolOwner,
        "post",
        `/school-backups/${school._id}/${id}/download`,
        { currentPassword: password },
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await call(
        app,
        schoolOwner,
        "post",
        `/school-backups/${school._id}/${id}/inspect`,
        { currentPassword: password, passphrase },
      )
    ).status,
    200,
  );
  const stage = await tenant.stage(id, String(school._id), schoolOwner, {
    passphrase,
    schoolCode: school.schoolCode,
  });
  assert.ok(stage.stageId);
  await assert.rejects(
    tenant.activate(id, String(school._id), schoolOwner, {
      passphrase,
      schoolCode: school.schoolCode,
      confirmation: "RESTORE SCHOOL",
      reason: "Expiry must not be bypassed",
    }),
    /read-only|expired/i,
  );
  assert.equal(
    (
      await call(
        app,
        schoolOwner,
        "post",
        `/school-backups/${school._id}/${id}/activate`,
        {
          currentPassword: password,
          passphrase,
          schoolCode: school.schoolCode,
          confirmation: "RESTORE SCHOOL",
          reason: "Expiry test",
        },
      )
    ).status,
    403,
  );
  const archiveText = JSON.stringify(
    await tenant.inspect(tenant.file(id), passphrase),
  );
  assert.ok(!archiveText.includes("_licenseInstalled"));
  const database = `school_recovery_${new mongoose.Types.ObjectId()}`;
  const target = mongoose.connection.getClient().db(database);
  await target.collection("schools").insertMany(await School.find({}).lean());
  await target.collection("users").insertOne(owner.toObject());
  await target
    .collection("_recoveryProof")
    .insertOne({
      _id: "verified",
      targetDatabase: database,
      schoolIds: [String(school._id), String(otherSchool._id)],
    });
  const activation = await call(
    app,
    owner,
    "post",
    "/desktop/activate-recovery",
    { database, password },
  );
  assert.equal(activation.status, 403);
  assert.equal(activation.body.code, "LICENSE_READ_ONLY");
});
test("license gate applies to every school role and platform school writes without blocking portability or password recovery", async () => {
  for (const role of ["school_admin", "teacher", "student", "parent"]) {
    const req = {
      method: "POST",
      originalUrl: "/api/student/homework/123/submission",
      school,
      user: { role },
      app: { locals: { licenses: verifier } },
    };
    await assert.rejects(enforceSchoolLicense(config, req), /expired/i);
  }
  for (const url of [
    `/schools/${String(school._id).toUpperCase()}`,
    `/schools/${school._id}/administrators`,
  ]) {
    const response = await call(app, owner, "put", url, {});
    assert.equal(response.status, 403);
    assert.equal(response.body.code, "LICENSE_READ_ONLY");
  }
  for (const [method, url] of [
    ["GET", "/api/school/reports/export.csv"],
    ["POST", "/api/auth/change-password"],
    ["POST", `/api/school/documents/${school._id}/prepare-print`],
    ["POST", "/api/cloud-backups/owner/upload"],
  ])
    assert.equal(licenseWriteExempt({ method, originalUrl: url }), true);
  assert.equal(
    licenseWriteExempt({
      method: "POST",
      originalUrl: `/api/school-backups/${school._id}/${randomUUID()}/activate`,
    }),
    false,
  );
});
test("renewal restores writes, keeps exact price history and rejects replay, foreign installations and shortened periods", async () => {
  await assert.rejects(
    issuer.issue(
      issueInput({ kind: "renewal", installationId: randomUUID() }),
      owner,
    ),
    /transfer/,
  );
  await assert.rejects(
    issuer.issue(
      issueInput({ kind: "renewal", expiresAt: initial.payload.expiresAt }),
      owner,
    ),
  );
  renewed = await issuer.issue(
    issueInput({
      kind: "renewal",
      term: "2026/2027 Second Term",
      startsAt: clock.toISOString(),
      expiresAt: new Date(+clock + 90 * DAY).toISOString(),
    }),
    owner,
  );
  assert.equal(renewed.payload.amountMinor, plan.priceMinor + 10000);
  assert.equal(renewed.payload.serial, 2);
  assert.equal(
    (await verifier.install(renewed.token, school.schoolCode, schoolOwner))
      .readOnly,
    false,
  );
  await assert.rejects(
    verifier.install(initial.token, school.schoolCode, schoolOwner),
    /newer license/,
  );
});
test("one owner-issued trial per school; disabled packages cannot issue; concurrent issuance is atomic", async () => {
  const code = newSchoolCode();
  const trial = await issuer.issue(
    issueInput({ schoolCode: code, kind: "trial" }),
    owner,
  );
  assert.equal(
    +new Date(trial.payload.expiresAt) - +new Date(trial.payload.startsAt),
    14 * DAY,
  );
  assert.equal(trial.payload.amountMinor, 0);
  await assert.rejects(
    issuer.issue(issueInput({ schoolCode: code, kind: "trial" }), owner),
    /already has/,
  );
  await issuer.savePackage({ ...plan, enabled: false }, owner);
  await assert.rejects(
    issuer.issue(issueInput({ schoolCode: newSchoolCode() }), owner),
    /enabled/,
  );
  await issuer.savePackage(plan, owner);
  const duplicate = issueInput({ schoolCode: newSchoolCode() });
  const outcomes = await Promise.allSettled([
    issuer.issue(duplicate, owner),
    issuer.issue(duplicate, owner),
  ]);
  assert.equal(outcomes.filter((v) => v.status === "fulfilled").length, 1);
});

test("full recovery preserves current signed license and clock instead of restoring an obsolete license", async () => {
  const target = mongoose.connection
    .getClient()
    .db("milestone19_license_recovery_test");
  await target.collection("schools").insertOne(school.toObject());
  const id = `${config.LICENSE_INSTALLATION_ID}:${school.schoolCode}`;
  await target
    .collection("_licenseInstalled")
    .insertOne({
      _id: id,
      token: initial.token,
      serial: initial.payload.serial,
    });
  await verifier.prepareRecovery(target, owner);
  const installed = await target
    .collection("_licenseInstalled")
    .findOne({ _id: id });
  assert.equal(installed.token, renewed.token);
  const recovered = new LicenseService(config, {
    db: target,
    now: () => clock,
  });
  assert.equal((await recovered.status(school.schoolCode)).state, "active");
  await assert.rejects(
    recovered.install(initial.token, school.schoolCode, owner),
    /newer license/,
  );
  const before = await verifier
    .table("Clock")
    .findOne({ _id: config.LICENSE_INSTALLATION_ID });
  assert.equal(
    +(
      await target
        .collection("_licenseClock")
        .findOne({ _id: config.LICENSE_INSTALLATION_ID })
    ).highWater,
    +before.highWater,
  );
});
test("signed transfer retains the remaining term, retires the old installation and blocks old-license reactivation", async () => {
  const target = randomUUID();
  const moved = await issuer.issue(
    issueInput({ kind: "transfer", installationId: target }),
    owner,
  );
  assert.equal(moved.payload.expiresAt, renewed.payload.expiresAt);
  assert.equal(moved.payload.amountMinor, 0);
  assert.equal(
    (await verifier.install(moved.token, school.schoolCode, schoolOwner)).state,
    "transferred",
  );
  await assert.rejects(
    verifier.install(renewed.token, school.schoolCode, schoolOwner),
    /newer license/,
  );
  const replacement = new LicenseService(
    { ...config, LICENSE_INSTALLATION_ID: target },
    { now: () => clock },
  );
  assert.equal(
    (await replacement.install(moved.token, school.schoolCode, owner)).state,
    "active",
  );
  await assert.rejects(
    issuer.issue(issueInput({ kind: "renewal" }), owner),
    /transfer/,
  );
});
test("clock rollback and installed-token corruption fail closed without removing backups", async () => {
  const target = randomUUID(),
    code = newSchoolCode();
  const service = new LicenseService(
    { ...config, LICENSE_INSTALLATION_ID: target },
    { now: () => clock },
  );
  const token = signLicense(
    {
      ...renewed.payload,
      schoolCode: code,
      installationId: target,
      issuedAt: clock.toISOString(),
    },
    privateKey,
  );
  await service.install(token, code, owner);
  const saved = clock;
  clock = new Date(+clock - 301000);
  assert.equal((await service.status(code)).state, "clock_error");
  clock = saved;
  await service
    .table("Installed")
    .updateOne({ _id: `${target}:${code}` }, { $set: { token: "corrupted" } });
  assert.equal((await service.status(code)).state, "invalid");
  assert.equal(
    (await new LicenseService({ LICENSE_MODE: "off" }).status(code)).readOnly,
    false,
  );
});
test("persistent desktop identity survives restart; invalid identity is not regenerated; UI and packaging parse", async () => {
  const root = path.join(folder, "identity");
  await fs.mkdir(root);
  const id = await installationId(root);
  assert.equal(await installationId(root), id);
  await fs.writeFile(path.join(root, "license-installation.json"), "{}");
  await assert.rejects(installationId(root), /Invalid licensing/);
  for (const file of [
    "frontend/src/pages/Licenses.jsx",
    "frontend/src/components/LicenseNotice.jsx",
    "frontend/src/components/Layout.jsx",
    "frontend/src/App.jsx",
  ])
    await transform(await fs.readFile(file, "utf8"), { loader: "jsx" });
  assert.match(
    await fs.readFile("desktop/build.cjs", "utf8"),
    /"licensing.cjs"/,
  );
});
