import { test } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import request from "supertest";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { createApp } from "../src/app.js";
import { initializeDatabase } from "../src/initializeDatabase.js";
import { School } from "../src/models/School.js";
import { User } from "../src/models/User.js";
import { Announcement } from "../src/models/Announcement.js";
import { LicenseService } from "../src/services/licenses.js";
import { OwnerMessageService } from "../src/services/ownerMessages.js";
import { OwnerConsoleService } from "../src/services/ownerConsole.js";
import {
  portalProjection,
  validateProjection,
} from "../src/services/cloudProjection.js";
import {
  readOwnerMessageConfig,
  messageProof,
  validMessageProof,
} from "../src/services/ownerMessageProtocol.js";
test("owner message pairing is separate from licenses and binds school, installation, time and nonce", () => {
  const peer = {
    schoolCode: "SCH-11111111-1111-4111-8111-111111111111",
    installationId: randomUUID(),
    key: Buffer.alloc(32, 33).toString("base64"),
  };
  const packet = {
    token: "signed-license-fixture",
    nonce: "ab".repeat(32),
    issuedAt: new Date().toISOString(),
  };
  packet.signature = messageProof(peer, packet);
  assert(validMessageProof(peer, packet));
  assert(!validMessageProof(null, packet));
  assert(!validMessageProof({ ...peer, installationId: randomUUID() }, packet));
  assert(!validMessageProof(peer, { ...packet, nonce: "cd".repeat(32) }));
  assert(!validMessageProof(peer, { ...packet, token: "other-license" }));
  assert(!validMessageProof(peer, packet, new Date(Date.now() + 121000)));
  assert.deepEqual(readOwnerMessageConfig({}), { OWNER_MESSAGE_PEERS: [] });
  assert.throws(() =>
    readOwnerMessageConfig({
      OWNER_MESSAGE_PEERS: JSON.stringify([peer, peer]),
    }),
  );
});
test("private owner messages enforce issuer, administrator and school boundaries and survive authenticated offline collection", async () => {
  const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  try {
    await mongoose.connect(mongo.getUri("owner_messages_isolated"));
    await initializeDatabase();
    const password = "Synthetic-owner-message-2026!",
      hash = await bcrypt.hash(password, 4),
      keys = generateKeyPairSync("ed25519");
    const owner = await User.create({
      role: "super_admin",
      name: "Message Owner",
      email: "owner@messages.test",
      passwordHash: hash,
    });
    const config = {
      NODE_ENV: "test",
      JWT_SECRET: "m".repeat(40),
      FRONTEND_ORIGIN: "http://localhost:5173",
      LICENSE_MODE: "issuer",
      LICENSE_OWNER_ID: String(owner._id),
      LICENSE_INSTALLATION_ID: randomUUID(),
      LICENSE_PUBLIC_KEY: keys.publicKey,
      LICENSE_PRIVATE_KEY: keys.privateKey,
    };
    const school = await School.create({
      name: "Private Alpha",
      city: "Lagos",
      country: "Nigeria",
      schoolType: "Primary",
      createdBy: owner._id,
    });
    const other = await School.create({
      name: "Private Beta",
      city: "Lagos",
      country: "Nigeria",
      schoolType: "Primary",
      createdBy: owner._id,
    });
    const admin = await User.create({
      schoolId: school._id,
      role: "school_admin",
      name: "Admin",
      email: "admin@messages.test",
      passwordHash: hash,
    });
    const foreign = await User.create({
      schoolId: other._id,
      role: "school_admin",
      name: "Other Admin",
      email: "other@messages.test",
      passwordHash: hash,
    });
    school.backupOwnerId = admin._id;
    await school.save();
    config.OWNER_MESSAGE_PEERS = [
      {
        schoolCode: school.schoolCode,
        installationId: config.LICENSE_INSTALLATION_ID,
        key: Buffer.alloc(32, 17).toString("base64"),
      },
    ];
    const licenses = new LicenseService(config),
      service = new OwnerMessageService(config, licenses);
    const app = createApp(config, { licenses });
    const cookie = (u) =>
      `dev_bigi_session=${jwt.sign({ version: 0 }, config.JWT_SECRET, { subject: String(u._id), issuer: "dev-bigi", audience: "dev-bigi-web" })}`;
    const send = (user, input) =>
      request(app)
        .post("/api/owner-messages")
        .set("Origin", config.FRONTEND_ORIGIN)
        .set("Cookie", cookie(user))
        .send(input);
    const input = {
      schoolCode: school.schoolCode,
      title: "Private school support",
      body: "Only the chosen administrators should see this.",
      recipientIds: [String(admin._id)],
      currentPassword: password,
    };
    await send(admin, input).expect(403);
    await send(owner, { ...input, currentPassword: "wrong" }).expect(403);
    await send(owner, { ...input, recipientIds: [String(foreign._id)] }).expect(
      400,
    );
    const sent = await send(owner, input).expect(201),
      noticeId = sent.body.record._id;
    const direct = await request(app)
      .get("/api/notifications")
      .set("Cookie", cookie(admin))
      .expect(200);
    const event = direct.body.records.find((r) =>
      r.title.includes(input.title),
    );
    assert(event);
    await request(app)
      .get("/api/notifications/" + event.key)
      .set("Cookie", cookie(foreign))
      .expect(404);
    await request(app)
      .get("/api/school/announcements/manage/" + noticeId)
      .set("Cookie", cookie(admin))
      .expect(404);
    assert(
      (
        await request(app)
          .get("/api/school/announcements")
          .set("Cookie", cookie(admin))
      ).body.records.some((r) => r._id === noticeId),
    );
    const projection = await portalProjection(school._id);
    assert(!JSON.stringify(projection).includes(input.body));
    validateProjection(projection, {
      schoolId: String(school._id),
      schoolCode: school.schoolCode,
    });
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
    const issued = await licenses.issue(
      {
        schoolCode: school.schoolCode,
        schoolName: school.name,
        installationId: config.LICENSE_INSTALLATION_ID,
        packageId: "standard",
        kind: "trial",
        term: "Test",
        reason: "Private message fixture",
      },
      owner,
    );
    const verifierConfig = {
      ...config,
      LICENSE_MODE: "verifier",
      LICENSE_ACTIVATION_URL: "https://issuer.example.test",
    };
    delete verifierConfig.LICENSE_PRIVATE_KEY;
    delete verifierConfig.LICENSE_OWNER_ID;
    const verifier = new LicenseService(verifierConfig);
    await assert.rejects(
      service.exchange({
        token: issued.token,
        nonce: "00".repeat(32),
        issuedAt: new Date().toISOString(),
        signature: "00".repeat(32),
      }),
      (e) => e.status === 403,
    );
    await verifier.install(issued.token, school.schoolCode, admin);
    let saved;
    const client = new OwnerMessageService(verifierConfig, verifier, {
      send: async (_origin, _path, packet) => {
        saved = await service.exchange(packet);
        return saved;
      },
    });
    // Simulate a separate customer copy after checking issuer-local delivery.
    await Announcement.deleteOne({ _id: noticeId });
    await client.sync(school);
    const replica = await Announcement.findById(noticeId);
    assert.equal(replica.ownerReplica, true);
    assert.equal(String(replica.createdBy), String(admin._id));
    const updated = +replica.updatedAt;
    await client.sync(school);
    assert.equal(+(await Announcement.findById(noticeId)).updatedAt, updated);
    const replay = new OwnerMessageService(verifierConfig, verifier, {
      send: async () => saved,
    });
    await assert.rejects(replay.sync(school));
    const invalid = new OwnerMessageService(verifierConfig, verifier, {
      send: async () => ({ token: saved.token.slice(0, -5) + "AAAAA" }),
    });
    await assert.rejects(invalid.sync(school));
    const offline = new OwnerMessageService(verifierConfig, verifier, {
      send: async () => {
        throw Error("Offline");
      },
    });
    offline.refreshSoon(school);
    await Promise.all([...offline.pending.values()]);
    assert(await Announcement.findById(noticeId));
    const receipt = await request(app)
      .post("/api/notifications/read")
      .set("Origin", config.FRONTEND_ORIGIN)
      .set("Cookie", cookie(admin))
      .send({ key: event.key })
      .expect(204);
    assert.equal(receipt.status, 204);
    assert.equal(
      (
        await request(app)
          .get("/api/notifications")
          .set("Cookie", cookie(admin))
      ).body.records.find((r) => r.key === event.key).read,
      true,
    );
    await request(app)
      .post(`/api/owner-messages/${noticeId}/withdraw`)
      .set("Origin", config.FRONTEND_ORIGIN)
      .set("Cookie", cookie(owner))
      .send({ schoolCode: school.schoolCode, currentPassword: password })
      .expect(204);
    await client.sync(school);
    assert.equal(await Announcement.findById(noticeId), null);
    const externalCode = `SCH-${randomUUID().toUpperCase()}`;
    await new OwnerConsoleService(licenses).registerExternal(
      {
        schoolCode: externalCode,
        name: "External Offline School",
        city: "Lagos",
        installationId: randomUUID(),
      },
      owner,
    );
    await send(owner, {
      ...input,
      schoolCode: externalCode,
      recipientIds: [],
    }).expect(201);
    const externalList = await request(app)
      .get("/api/owner-messages")
      .query({ schoolCode: externalCode })
      .set("Cookie", cookie(owner))
      .expect(200);
    assert.equal(externalList.body.records.length, 1);
    assert.equal(externalList.body.recipients.length, 0);
    const remote = createApp({
      ...verifierConfig,
      CLOUD_SYNC_MODE: "receiver",
      CLOUD_SYNC_PEERS: [],
    });
    await request(remote)
      .get("/api/owner-messages")
      .set("Cookie", cookie(admin))
      .expect(403);
  } finally {
    await mongoose.disconnect();
    await mongo.stop();
  }
});
