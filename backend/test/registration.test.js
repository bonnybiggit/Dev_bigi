import { test } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import request from "supertest";
import { transform } from "esbuild";
import fs from "node:fs/promises";
import { createApp } from "../src/app.js";
import { User } from "../src/models/User.js";
import { School } from "../src/models/School.js";
import { LicenseService } from "../src/services/licenses.js";
import { EmailOutbox } from "../src/services/emailOutbox.js";
import { DAY } from "../src/services/licenseProtocol.js";
import { readRegistrationConfig } from "../src/services/email.js";

test("registration verifies email, atomically provisions one seven-day trial, and safely retries", async () => {
  const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  try {
    await mongoose.connect(mongo.getUri("registration_focused_test"));
    await Promise.all([School.init(), User.init()]);
    const owner = await User.create({
      name: "Platform Owner",
      email: "owner@example.com",
      passwordHash: "unused",
      role: "super_admin",
    });
    const keys = generateKeyPairSync("ed25519");
    const config = {
      NODE_ENV: "test",
      JWT_SECRET: "s".repeat(40),
      FRONTEND_ORIGIN: "http://localhost:5173",
      LICENSE_MODE: "issuer",
      LICENSE_OWNER_ID: String(owner._id),
      LICENSE_INSTALLATION_ID: randomUUID(),
      LICENSE_PRIVATE_KEY: keys.privateKey,
      LICENSE_PUBLIC_KEY: keys.publicKey,
      SELF_REGISTRATION_ENABLED: true,
      SELF_REGISTRATION_PACKAGE_ID: "standard",
      EMAIL_NOTIFICATIONS_ENABLED: true,
      REGISTRATION_OTP_SECRET: "o".repeat(40),
    };
    const licenses = new LicenseService(config),
      messages = [];
    const outbox = new EmailOutbox(config, {
      mail: async (_config, message) => messages.push(message),
    });
    await licenses.savePackage(
      {
        id: "standard",
        name: "Standard",
        description: "Test",
        currency: "NGN",
        priceMinor: 10000,
        trialDays: 14,
        enabled: true,
      },
      owner,
    );
    const app = createApp(config, { licenses, emailOutbox: outbox });
    const post = (path, body) =>
      request(app)
        .post("/api/registration" + path)
        .set("Origin", config.FRONTEND_ORIGIN)
        .send(body);
    assert.equal(
      (
        await request(
          createApp({ ...config, SELF_REGISTRATION_ENABLED: false }),
        ).get("/api/registration")
      ).body.enabled,
      false,
    );
    const body = {
      account: {
        name: "School Owner",
        email: "ADMIN@example.com",
        password: "Strong-password-2026!",
      },
      school: {
        name: "Trial School",
        city: "Lagos",
        country: "Nigeria",
        schoolType: "Primary",
      },
    };
    const pending = await post("", body);
    assert.equal(pending.status, 202, JSON.stringify(pending.body));
    assert.equal(await School.countDocuments(), 0);
    assert.equal(await User.countDocuments({ email: "admin@example.com" }), 0);
    await outbox.deliver();
    assert.equal(messages.length, 1);
    const code = messages[0].text.match(/code is (\d{6})/)[1];
    const proof = { ...pending.body, code };
    assert.equal(
      (
        await post("/verify", {
          ...proof,
          code: code === "000000" ? "111111" : "000000",
        })
      ).status,
      403,
    );
    const verified = await post("/verify", proof);
    assert.equal(verified.status, 200, JSON.stringify(verified.body));
    const school = await School.findById(verified.body.schoolId),
      user = await User.findOne({ email: "admin@example.com" });
    assert(user.emailVerifiedAt instanceof Date);
    assert.equal(String(school.backupOwnerId), String(user._id));
    const status = await licenses.status(school.schoolCode);
    assert.equal(status.state, "trial");
    assert.equal(
      +new Date(status.license.expiresAt) - +new Date(status.license.startsAt),
      7 * DAY,
    );
    assert.equal(status.license.amountMinor, 0);
    assert.equal((await post("/verify", proof)).status, 403);
    assert.equal((await post("/complete", proof)).status, 200);
    assert.equal(await School.countDocuments(), 1);
    assert.equal(
      await mongoose.connection.db
        .collection("_licenseIssued")
        .countDocuments(),
      1,
    );
    await outbox.deliver();
    assert.equal(messages.length, 2);
    assert.equal((await post("", body)).status, 409);
    // The same issuer service supports customer installations without granting owner privileges.
    for (const licenseChoice of ["trial", "owner"]) {
      const installationId = randomUUID();
      const customer = {
        ...body,
        licenseChoice,
        installationId,
        account: {
          ...body.account,
          email: `${licenseChoice}@customer.example`,
        },
        school: {
          ...body.school,
          name: `External ${licenseChoice} School`,
          address: "12 School Road",
          state: "Lagos",
          lga: "Ikeja",
          town: "Ikeja",
          locationMode: "structured",
        },
      };
      const started = await request(app)
        .post("/api/registration")
        .send(customer);
      assert.equal(started.status, 202, JSON.stringify(started.body));
      await outbox.deliver();
      const message = messages.findLast(
        (value) => value.to === customer.account.email,
      );
      const code = message.text.match(/code is (\d{6})/)[1];
      const finished = await post("/verify", { ...started.body, code });
      assert.equal(finished.status, 200, JSON.stringify(finished.body));
      assert.equal(finished.body.installationId, installationId);
      assert.match(finished.body.schoolCode, /^SCH-/);
      assert.equal(
        (await User.findById(finished.body.administratorId)).role,
        "school_admin",
      );
      assert.equal(
        await licenses.table("Installed").countDocuments({
          _id: `${installationId}:${finished.body.schoolCode}`,
        }),
        0,
      );
      if (licenseChoice === "trial")
        assert.equal(
          licenses.decode(finished.body.token).installationId,
          installationId,
        );
      else {
        assert.equal(finished.body.token, null);
        assert.equal(finished.body.expiresAt, null);
      }
    }
  } finally {
    await mongoose.disconnect();
    await mongo.stop();
  }
});
test("registration configuration and sign-up JSX are valid without a build", async () => {
  assert.equal(readRegistrationConfig({}).SELF_REGISTRATION_ENABLED, false);
  assert.throws(() =>
    readRegistrationConfig({ SELF_REGISTRATION_ENABLED: "true" }),
  );
  await transform(
    await fs.readFile(
      new URL("../../frontend/src/pages/Register.jsx", import.meta.url),
      "utf8",
    ),
    { loader: "jsx" },
  );
  await transform(
    await fs.readFile(
      new URL(
        "../../frontend/src/components/DesktopSetup.jsx",
        import.meta.url,
      ),
      "utf8",
    ),
    { loader: "jsx" },
  );
});
import { EmailVerification } from "../src/services/emailVerification.js";
test("verification rejects expired and exhausted codes and consumes a valid code only once", async () => {
  let row,
    sent,
    now = new Date("2026-12-03T00:00:00Z");
  const table = {
    insertOne: async (value) => {
      row = value;
    },
    deleteOne: async () => {
      row = null;
    },
    findOneAndUpdate: async (filter) => {
      if (
        !row ||
        row._id !== filter._id ||
        row.schoolCode !== filter.schoolCode ||
        row.purpose !== filter.purpose ||
        row.used ||
        row.attempts >= 5 ||
        +row.expiresAt <= +now
      )
        return null;
      row.attempts++;
      return { ...row };
    },
    updateOne: async () => {
      if (row.used) return { modifiedCount: 0 };
      row.used = true;
      return { modifiedCount: 1 };
    },
  };
  const verifier = new EmailVerification({
    collection: () => table,
    send: async (value) => {
      sent = value;
    },
    now: () => now,
    secret: "s".repeat(40),
  });
  const challenge = await verifier.challenge(
    "school",
    "admin@example.com",
    "registration",
  );
  assert.notEqual(row.codeHash, sent.code);
  const proof = { ...challenge, code: sent.code };
  await assert.rejects(verifier.consume(proof, "other-school", "registration"));
  await verifier.consume(proof, "school", "registration");
  await assert.rejects(verifier.consume(proof, "school", "registration"));
  await verifier.challenge("school", "admin@example.com", "registration");
  for (let n = 0; n < 5; n++)
    await assert.rejects(
      verifier.consume(
        { challengeId: sent.challengeId, code: "000000" },
        "school",
        "registration",
      ),
    );
  await assert.rejects(
    verifier.consume(
      { challengeId: sent.challengeId, code: sent.code },
      "school",
      "registration",
    ),
  );
  await verifier.challenge("school", "admin@example.com", "registration");
  now = new Date(+now + 600000);
  await assert.rejects(
    verifier.consume(
      { challengeId: sent.challengeId, code: sent.code },
      "school",
      "registration",
    ),
  );
});
