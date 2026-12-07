import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import mongoose from "mongoose";
import request from "supertest";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { createApp } from "../src/app.js";
import { School, newSchoolCode } from "../src/models/School.js";
import { User } from "../src/models/User.js";
import { LicenseService } from "../src/services/licenses.js";
import {
  DAY,
  signLicense,
  assertCustomerLicenseConfig,
} from "../src/services/licenseProtocol.js";

test("customer onboarding verifies before local provisioning, preserves identity, activates licenses and denies commercial owner access", async (t) => {
  const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  const keys = generateKeyPairSync("ed25519");
  try {
    for (const choice of ["trial", "owner"])
      await t.test(choice, async () => {
        await mongoose.connect(mongo.getUri("customer_onboarding_" + choice));
        await Promise.all([School.createIndexes(), User.createIndexes()]);
        const config = {
          NODE_ENV: "test",
          DESKTOP_MODE: true,
          JWT_SECRET: "customer-test-secret-".repeat(3),
          FRONTEND_ORIGIN: "http://localhost:5173",
          LICENSE_MODE: "verifier",
          LICENSE_PUBLIC_KEY: keys.publicKey,
          LICENSE_INSTALLATION_ID: randomUUID(),
          LICENSE_ACTIVATION_URL: "https://issuer.example.com",
        };
        const schoolCode = newSchoolCode(),
          schoolId = String(new mongoose.Types.ObjectId()),
          administratorId = String(new mongoose.Types.ObjectId());
        const registrationId = randomUUID();
        let challengeId = randomUUID();
        const body = {
          account: {
            name: "Customer Administrator",
            email: "customer@example.test",
            password: "Customer-password-2026!",
          },
          school: {
            name: "Customer School",
            address: "10 School Road",
            city: "Ikeja",
            country: "Nigeria",
            state: "Lagos",
            lga: "Ikeja",
            town: "Ikeja",
            locationMode: "structured",
            schoolType: "Primary",
          },
          licenseChoice: choice,
        };
        const now = new Date(),
          payload = {
            version: 1,
            licenseId: randomUUID(),
            serial: 1,
            schoolCode,
            schoolName: body.school.name,
            installationId: config.LICENSE_INSTALLATION_ID,
            kind: "trial",
            package: {
              id: "standard",
              name: "Standard",
              description: "",
              currency: "NGN",
              priceMinor: 10000,
              trialDays: 7,
              enabled: true,
            },
            term: "Self-service seven-day trial",
            amountMinor: 0,
            issuedAt: now.toISOString(),
            startsAt: now.toISOString(),
            expiresAt: new Date(+now + 7 * DAY).toISOString(),
            previousLicenseId: null,
            previousInstallationId: null,
          };
        const token = signLicense(payload, keys.privateKey);
        let verified = false,
          mode = "normal",
          calls = 0;
        const registrationTransport = async (origin, route, packet) => {
          calls++;
          assert.equal(origin, config.LICENSE_ACTIVATION_URL);
          if (route === "/api/registration") {
            assert.equal(packet.installationId, config.LICENSE_INSTALLATION_ID);
            assert.equal(packet.school.address, body.school.address);
            return { registrationId, challengeId };
          }
          if (route === "/api/registration/status")
            return {
              email: body.account.email,
              retryAfterSeconds: 0,
              delivery: "sent",
            };
          if (route === "/api/registration/challenge") {
            assert.equal(packet.registrationId, registrationId);
            assert.equal(packet.challengeId, challengeId);
            assert.equal(
              packet.details.installationId,
              config.LICENSE_INSTALLATION_ID,
            );
            challengeId = randomUUID();
            return { registrationId, challengeId };
          }
          if (
            packet.code !== "123456" ||
            packet.challengeId !== challengeId ||
            (route.endsWith("/verify") && verified)
          )
            throw Object.assign(new Error("Invalid code"), { status: 403 });
          verified = true;
          return {
            schoolId,
            schoolCode,
            administratorId,
            installationId:
              mode === "wrong-installation"
                ? randomUUID()
                : config.LICENSE_INSTALLATION_ID,
            licenseChoice: choice,
            expiresAt: choice === "trial" ? payload.expiresAt : null,
            token:
              choice === "trial"
                ? mode === "invalid-signature"
                  ? token.slice(0, -2) + "AA"
                  : token
                : null,
          };
        };
        const licenses = new LicenseService(config),
          app = createApp(config, { licenses, registrationTransport });
        const post = (client, url, data) =>
          client
            .post("/api" + url)
            .set("Origin", config.FRONTEND_ORIGIN)
            .send(data);
        assert.equal(
          (await request(app).get("/api/registration")).body.enabled,
          true,
        );
        assert.equal(
          (
            await post(request(app), "/registration", {
              ...body,
              role: "super_admin",
            })
          ).status,
          400,
        );
        assert.equal(
          (
            await post(request(app), "/registration", {
              ...body,
              school: { ...body.school, schoolCode },
            })
          ).status,
          400,
        );
        assert.equal(
          (await post(request(app), "/registration", body)).status,
          202,
        );
        assert.equal(await User.countDocuments(), 0);
        const obsoleteId = challengeId;
        const changedDetails = {
          ...body,
          account: { ...body.account, email: "corrected@example.test" },
        };
        const revised = await post(request(app), "/registration/challenge", {
          registrationId,
          challengeId,
          details: changedDetails,
        });
        assert.equal(revised.status, 202, JSON.stringify(revised.body));
        body.account.email = changedDetails.account.email;
        const delivery = await post(
          request(app),
          "/registration/status",
          revised.body,
        );
        assert.equal(delivery.body.email, body.account.email);
        assert.equal(delivery.body.delivery, "sent");
        assert.equal(
          (
            await post(request(app), "/registration/verify", {
              registrationId,
              challengeId: obsoleteId,
              code: "123456",
            })
          ).status,
          403,
        );
        assert.equal(
          (
            await mongoose.connection.db
              .collection("_customerRegistration")
              .findOne({ _id: registrationId })
          ).account.email,
          body.account.email,
        );
        const proof = { registrationId, challengeId, code: "123456" };
        assert.equal(
          (
            await post(request(app), "/registration/verify", {
              ...proof,
              code: "000000",
            })
          ).status,
          403,
        );
        mode = "wrong-installation";
        assert.equal(
          (await post(request(app), "/registration/verify", proof)).status,
          403,
        );
        assert.equal(await School.countDocuments(), 0);
        if (choice === "trial") {
          mode = "invalid-signature";
          assert.equal(
            (await post(request(app), "/registration/complete", proof)).status,
            400,
          );
          assert.equal(await User.countDocuments(), 0);
        }
        mode = "normal";
        const completed = await post(
          request(app),
          "/registration/complete",
          proof,
        );
        assert.equal(completed.status, 200, JSON.stringify(completed.body));
        assert.equal(completed.body.schoolCode, schoolCode);
        assert.equal(completed.body.token, undefined);
        assert.equal(
          (await post(request(app), "/registration/complete", proof)).status,
          200,
        );
        assert.equal(await User.countDocuments(), 1);
        assert.equal(await User.countDocuments({ role: "super_admin" }), 0);
        assert(
          (await User.findById(administratorId)).emailVerifiedAt instanceof
            Date,
        );
        assert.equal(await School.countDocuments(), 1);
        const school = await School.findById(schoolId);
        assert.equal(school.address, body.school.address);
        assert.equal(school.lga, "Ikeja");
        assert.equal(String(school.backupOwnerId), administratorId);
        school.schoolCode = newSchoolCode();
        await school.save();
        assert.equal((await School.findById(schoolId)).schoolCode, schoolCode);
        const agent = request.agent(app);
        const login = await post(agent, "/auth/school-login", {
          email: body.account.email,
          password: body.account.password,
          schoolCode,
        });
        assert.equal(login.status, 200, JSON.stringify(login.body));
        assert.equal(login.body.user.role, "school_admin");
        assert.equal(
          (
            await post(request(app), "/auth/school-login", {
              email: body.account.email,
              password: body.account.password,
              schoolCode: newSchoolCode(),
            })
          ).status,
          401,
        );
        assert.equal(
          (await request(app).get(`/api/branding/schools/${schoolCode}`)).body
            .school.name,
          body.school.name,
        );
        assert.equal(
          (
            await post(request(app), "/auth/login", {
              email: body.account.email,
              password: body.account.password,
            })
          ).status,
          401,
        );
        assert.equal(
          (await agent.get("/api/licenses/owner/schools")).status,
          403,
        );
        assert.equal(
          (await post(agent, "/licenses/owner/issue", {})).status,
          403,
        );
        assert.equal(
          (await post(request(app), "/registration", body)).status,
          409,
        );
        assert.equal(
          (
            await post(request(app), "/desktop/setup", {
              mode: "school",
              owner: body.account,
              administrator: { ...body.account, email: "other@example.test" },
              school: { ...body.school, phone: "", email: "", logoUrl: "" },
            })
          ).status,
          403,
        );
        const status = await agent.get("/api/licenses/status");
        assert.equal(
          status.body.state,
          choice === "trial" ? "trial" : "unlicensed",
        );
        if (choice === "owner") {
          const locked = await post(agent, "/school/students", {});
          assert.equal(locked.body.code, "LICENSE_READ_ONLY");
          const paidToken = signLicense(
            {
              ...payload,
              kind: "subscription",
              term: "Owner-issued term",
              amountMinor: 10000,
            },
            keys.privateKey,
          );
          const imported = await post(agent, "/licenses/import", {
            token: paidToken,
            schoolCode,
            currentPassword: body.account.password,
          });
          assert.equal(imported.status, 200, JSON.stringify(imported.body));
          assert.equal(imported.body.state, "active");
        }
        assert(calls > 0);
        await mongoose.disconnect();
      });
    assert.throws(
      () =>
        new LicenseService({
          LICENSE_MODE: "issuer",
          DESKTOP_MODE: true,
          LICENSE_OWNER_ID: "owner",
        }).owner({ role: "super_admin", _id: "owner" }),
      /configured platform owner/,
    );
  } finally {
    await mongoose.disconnect();
    await mongo.stop();
  }
});

test("customer runtimes reject issuer mode, signing keys and commercial owner identities even when licensing is off", () => {
  for (const bad of [
    { LICENSE_MODE: "issuer" },
    { LICENSE_MODE: "off", LICENSE_PRIVATE_KEY: "secret" },
    { LICENSE_MODE: "verifier", LICENSE_OWNER_ID: "owner" },
  ]) {
    assert.throws(
      () => assertCustomerLicenseConfig(bad),
      /Customer desktops cannot contain/,
    );
    assert.throws(
      () => createApp({ ...bad, DESKTOP_MODE: true }),
      /Customer desktops cannot contain/,
    );
  }
  assert.doesNotThrow(() =>
    assertCustomerLicenseConfig({
      LICENSE_MODE: "verifier",
      LICENSE_PUBLIC_KEY: "public",
    }),
  );
});
