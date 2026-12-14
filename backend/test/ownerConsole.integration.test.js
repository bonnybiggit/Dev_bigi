import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import mongoose from "mongoose";
import bcrypt from "bcrypt";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { OwnerConsoleService } from "../src/services/ownerConsole.js";
import { LicenseService } from "../src/services/licenses.js";
import { verifyLicense, DAY } from "../src/services/licenseProtocol.js";
import { User } from "../src/models/User.js";
import { School } from "../src/models/School.js";
let mongo, owner, config, licenses, consoleService;
before(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri("owner_console_release_integration"));
  await Promise.all([User.init(), School.init()]);
  owner = await User.create({
    name: "Synthetic Release Owner",
    email: "release-owner@example.test",
    role: "super_admin",
    passwordHash: await bcrypt.hash("Synthetic-release-password-2026!", 4),
  });
  const keys = generateKeyPairSync("ed25519");
  config = {
    LICENSE_MODE: "issuer",
    LICENSE_OWNER_ID: String(owner._id),
    LICENSE_INSTALLATION_ID: randomUUID(),
    LICENSE_PRIVATE_KEY: keys.privateKey,
    LICENSE_PUBLIC_KEY: keys.publicKey,
  };
  licenses = new LicenseService(config);
  consoleService = new OwnerConsoleService(licenses);
  await licenses.savePackage(
    {
      id: "standard",
      name: "Standard",
      currency: "NGN",
      priceMinor: 10000,
      trialDays: 7,
      enabled: true,
    },
    owner,
  );
});
after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
async function school(name) {
  return School.create({
    name,
    city: "Lagos",
    country: "Nigeria",
    schoolType: "Primary",
    createdBy: owner._id,
  });
}
function payment(school, reference) {
  return {
    schoolCode: school.schoolCode,
    reference,
    method: "bank_transfer",
    currency: "NGN",
    amountMinor: 10000,
    paidAt: new Date().toISOString(),
    note: "Synthetic confirmed receipt",
  };
}
function command(school, paymentId, changes = {}) {
  return {
    requestId: randomUUID(),
    schoolCode: school.schoolCode,
    ...(paymentId ? { paymentId } : {}),
    license: {
      installationId: config.LICENSE_INSTALLATION_ID,
      packageId: "standard",
      kind: "subscription",
      term: "Synthetic release term",
      reason: "Synthetic payment confirmation",
      startsAt: new Date(Date.now() - 1000).toISOString(),
      expiresAt: new Date(Date.now() + 30 * DAY).toISOString(),
      ...changes,
    },
  };
}
test("real MongoDB payment allocation and issuance are atomic, idempotent, signed and activatable", async () => {
  const target = await school("Synthetic Allocation School"),
    receipt = payment(target, "INTEGRATION-001"),
    confirmed = await consoleService.confirmPayment(receipt, owner);
  const request = command(target, confirmed._id),
    result = await consoleService.issue(request, owner);
  assert.deepEqual(
    verifyLicense(result.token, config.LICENSE_PUBLIC_KEY),
    result.payload,
  );
  assert.equal(
    (await consoleService.issue(request, owner)).token,
    result.token,
  );
  assert.equal(
    (await consoleService.confirmPayment(receipt, owner))._id,
    confirmed._id,
  );
  const stored = await licenses
    .table("Payments")
    .findOne({ _id: confirmed._id });
  assert.equal(stored.licenseId, result.payload.licenseId);
  assert.equal(
    await licenses
      .table("Issued")
      .countDocuments({ "payload.schoolCode": target.schoolCode }),
    1,
  );
  const code = await consoleService.activationCode(
    result.payload.licenseId,
    owner,
  );
  const response = await consoleService.exchange({
    schoolCode: target.schoolCode,
    installationId: config.LICENSE_INSTALLATION_ID,
    activationCode: code.activationCode,
  });
  assert.equal(response.token, result.token);
  assert.equal(
    (await licenses.install(response.token, target.schoolCode, owner)).state,
    "active",
  );
  const report = await consoleService.report(
    {
      from: new Date(Date.now() - DAY).toISOString(),
      to: new Date(Date.now() + DAY).toISOString(),
    },
    owner,
  );
  assert.equal(report.currencies[0].confirmedMinor, 10000);
  assert.equal(report.currencies[0].allocatedMinor, 10000);
});
test("concurrent real transactions cannot allocate one receipt twice or overwrite an initial license", async () => {
  const target = await school("Synthetic Concurrent School"),
    receipt = await consoleService.confirmPayment(
      payment(target, "INTEGRATION-CONCURRENT"),
      owner,
    );
  const results = await Promise.allSettled([
    consoleService.issue(command(target, receipt._id), owner),
    consoleService.issue(command(target, receipt._id), owner),
  ]);
  assert.equal(results.filter((row) => row.status === "fulfilled").length, 1);
  assert.equal(
    await licenses
      .table("Issued")
      .countDocuments({ "payload.schoolCode": target.schoolCode }),
    1,
  );
  assert.equal(
    await licenses.table("Issuer").countDocuments({ _id: target.schoolCode }),
    1,
  );
  assert.ok(
    (await licenses.table("Payments").findOne({ _id: receipt._id })).licenseId,
  );
});
test("owner-issued one-term pilots remain free, bounded and installation-bound through extensions", async () => {
  const target = await school("Synthetic Pilot School");
  const begin = new Date(Date.now() - DAY).toISOString();
  const end = new Date(Date.now() + 90 * DAY).toISOString();
  const initial = await consoleService.issue(
    command(target, null, {
      kind: "trial",
      trialPeriod: "term",
      term: "2026/2027 First Term Pilot",
      startsAt: begin,
      expiresAt: end,
    }),
    owner,
  );
  assert.equal(initial.payload.amountMinor, 0);
  assert.equal(initial.payload.kind, "trial");
  assert.equal(initial.payload.expiresAt, end);
  assert.equal(initial.payload.schoolCode, target.schoolCode);
  await assert.rejects(
    consoleService.issue(
      command(target, null, {
        kind: "trial",
        trialPeriod: "term",
        startsAt: begin,
        expiresAt: new Date(Date.now() + 80 * DAY).toISOString(),
      }),
      owner,
    ),
    /extend the expiry/,
  );
  await assert.rejects(
    consoleService.issue(
      command(target, null, {
        kind: "trial",
        trialPeriod: "term",
        installationId: randomUUID(),
        startsAt: begin,
        expiresAt: new Date(Date.now() + 100 * DAY).toISOString(),
      }),
      owner,
    ),
    /retain its installation/,
  );
  // Individually valid dates must not extend the retained pilot past the total cap.
  await assert.rejects(
    consoleService.issue(
      command(target, null, {
        kind: "trial",
        trialPeriod: "term",
        startsAt: new Date(Date.now() + 80 * DAY).toISOString(),
        expiresAt: new Date(Date.now() + 400 * DAY).toISOString(),
      }),
      owner,
    ),
    /including extensions/,
  );
  const extended = await consoleService.issue(
    command(target, null, {
      kind: "trial",
      trialPeriod: "term",
      startsAt: begin,
      expiresAt: new Date(Date.now() + 100 * DAY).toISOString(),
    }),
    owner,
  );
  assert.equal(extended.payload.previousLicenseId, initial.payload.licenseId);
  assert.equal(extended.payload.amountMinor, 0);
  assert.equal(extended.payload.startsAt, initial.payload.startsAt);
});
test("failed real transactions leave confirmed money unallocated; trial renewal preserves school code", async () => {
  const target = await school("Synthetic Rollback School"),
    receipt = await consoleService.confirmPayment(
      payment(target, "INTEGRATION-ROLLBACK"),
      owner,
    );
  await assert.rejects(
    consoleService.issue(
      command(target, receipt._id, {
        expiresAt: new Date(Date.now() - DAY).toISOString(),
      }),
      owner,
    ),
  );
  assert.equal(
    (await licenses.table("Payments").findOne({ _id: receipt._id })).licenseId,
    null,
  );
  assert.equal(
    await licenses.table("Issuer").countDocuments({ _id: target.schoolCode }),
    0,
  );
  const trial = await consoleService.issue(
    command(target, null, { kind: "trial" }),
    owner,
  );
  assert.equal(
    +new Date(trial.payload.expiresAt) - +new Date(trial.payload.startsAt),
    7 * DAY,
  );
  const renewed = await consoleService.issue(
    command(target, receipt._id, { kind: "renewal" }),
    owner,
  );
  assert.equal(renewed.payload.schoolCode, target.schoolCode);
  assert.equal(renewed.payload.previousLicenseId, trial.payload.licenseId);
  assert.equal((await User.findById(owner._id)).role, "super_admin");
  assert.equal(
    (await School.findById(target._id)).schoolCode,
    target.schoolCode,
  );
});
