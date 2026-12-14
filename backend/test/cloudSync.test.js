import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import mongoose from "mongoose";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import request from "supertest";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { createApp } from "../src/app.js";
import { initializeDatabase } from "../src/initializeDatabase.js";
import { School } from "../src/models/School.js";
import { User } from "../src/models/User.js";
import { CloudSyncService } from "../src/services/cloudSync.js";
import {
  portalProjection,
  validateProjection,
  cloudFields,
} from "../src/services/cloudProjection.js";
import {
  MAX_AGE,
  MAX_SNAPSHOT,
  sealSnapshot,
  openSnapshot,
  packetHash,
  readCloudConfig,
  cloudUrl,
  publicIPv4,
  sendPacket,
} from "../src/services/cloudProtocol.js";
import { readConfig } from "../src/config.js";
import fs from "node:fs/promises";
import { transform } from "esbuild";
const EJSON = mongoose.mongo.BSON.EJSON;
const password = "Local-portal-password-2026!";
const base = {
  NODE_ENV: "test",
  JWT_SECRET: "cloud-sync-test-secret-at-least-32-characters",
  FRONTEND_ORIGIN: "https://portal.example.test",
  BACKUPS_ENABLED: false,
};
let mongo,
  client,
  sourceDb,
  receiverDb,
  a,
  b,
  source,
  receiver,
  sourceConfig,
  receiverConfig,
  app,
  remote,
  savedPacket,
  deliveries = 0;
const id = () => new mongoose.Types.ObjectId();
const cookie = (user) =>
  `dev_bigi_session=${jwt.sign({ version: user.sessionVersion || 0 }, base.JWT_SECRET, { subject: String(user._id), issuer: "dev-bigi", audience: "dev-bigi-web", expiresIn: "1h" })}`;
const clone = (value) => EJSON.parse(EJSON.stringify(value));
async function fixture(label) {
  const school = await School.create({
    name: label,
    city: "Lagos",
    country: "Nigeria",
    schoolType: "Primary",
    createdBy: id(),
    studentFinanceEnabled: true,
  });
  const owner = await User.create({
    name: "Owner",
    email: `${label}-owner@test.example`,
    role: "school_admin",
    schoolId: school._id,
    passwordHash: await bcrypt.hash(password, 4),
  });
  school.backupOwnerId = owner._id;
  await school.save();
  const schoolId = school._id,
    sessionId = id(),
    termId = id(),
    classId = id(),
    subjectId = id(),
    staffId = id(),
    guardianId = id();
  await sourceDb.collection("academicsessions").insertOne({
    _id: sessionId,
    schoolId,
    name: "2026/27",
    startDate: new Date("2026-09-01"),
    endDate: new Date("2027-07-01"),
    status: "active",
  });
  await sourceDb.collection("academicterms").insertOne({
    _id: termId,
    schoolId,
    sessionId,
    name: "First Term",
    startDate: new Date("2026-09-01"),
    endDate: new Date("2026-12-31"),
    status: "active",
  });
  await sourceDb.collection("schoolclasses").insertOne({
    _id: classId,
    schoolId,
    name: "Primary 1",
    arms: [],
    inactiveArms: [],
    status: "active",
  });
  await sourceDb.collection("subjects").insertOne({
    _id: subjectId,
    schoolId,
    classId,
    name: "Mathematics",
    status: "active",
  });
  await sourceDb.collection("staffs").insertOne({
    _id: staffId,
    schoolId,
    fullName: "Teacher",
    category: "teaching",
    status: "active",
    assignmentMode: "legacy",
    classIds: [classId],
    subjectIds: [subjectId],
    address: "DO-NOT-SYNC-STAFF-ADDRESS",
  });
  // Use model collection names rather than relying on English pluralization.
  if (mongoose.model("Staff").collection.name !== "staffs") {
    const row = await sourceDb.collection("staffs").findOne({ _id: staffId });
    await sourceDb
      .collection(mongoose.model("Staff").collection.name)
      .insertOne(row);
    await sourceDb.collection("staffs").deleteOne({ _id: staffId });
  }
  await sourceDb.collection("guardians").insertOne({
    _id: guardianId,
    schoolId,
    fullName: "Parent",
    status: "active",
    occupation: "PRIVATE-OCCUPATION",
  });
  const children = [0, 1].map((n) => ({
    _id: id(),
    schoolId,
    firstName: `Child ${n + 1}`,
    lastName: label,
    middleName: "",
    admissionNumber: `${label}-${n + 1}`.toUpperCase(),
    classId,
    sessionId,
    arm: "",
    admissionDate: new Date("2026-09-01"),
    status: "active",
    address: "PRIVATE-ADDRESS",
    dateOfBirth: new Date("2017-01-01"),
  }));
  await sourceDb.collection("students").insertMany(children);
  await sourceDb.collection("studentguardians").insertMany(
    children.map((s, n) => ({
      _id: id(),
      schoolId,
      guardianId,
      studentId: s._id,
      isActive: true,
      portalVerified: n === 0,
      relationship: "mother",
    })),
  );
  const parent = await User.create({
    name: "Parent",
    email: `${label}-parent@test.example`,
    role: "parent",
    schoolId,
    guardianId,
    passwordHash: owner.passwordHash,
  });
  const pupils = await User.create(
    children.map((s, n) => ({
      name: `Pupil ${n}`,
      email: `${label}-pupil${n}@test.example`,
      role: "student",
      schoolId,
      studentId: s._id,
      passwordHash: owner.passwordHash,
    })),
  );
  const invoiceIds = [id(), id()],
    examId = id(),
    cardIds = [id(), id()];
  await sourceDb.collection("invoices").insertMany(
    children.map((s, n) => ({
      _id: invoiceIds[n],
      schoolId,
      studentId: s._id,
      sessionId,
      termId,
      classId,
      reference: `INV-${n}`,
      studentName: s.firstName,
      admissionNumber: s.admissionNumber,
      sessionName: "2026/27",
      termName: "First Term",
      currency: "NGN",
      lines: [],
      billedMinor: 1000,
      paidMinor: 0,
      discountMinor: 0,
      adjustmentMinor: 0,
      balanceMinor: 1000,
      createdAt: new Date(),
    })),
  );
  await sourceDb.collection("feeclearances").insertMany(
    children.map((s) => ({
      _id: id(),
      schoolId,
      studentId: s._id,
      sessionId,
      termId,
      enabled: true,
      exempt: false,
    })),
  );
  await sourceDb.collection("examinations").insertMany([
    {
      _id: examId,
      schoolId,
      sessionId,
      termId,
      classId,
      name: "Published Exam",
      status: "published",
      publicationNumber: 1,
    },
    {
      _id: id(),
      schoolId,
      sessionId,
      termId,
      classId,
      name: "PRIVATE-DRAFT-EXAM",
      status: "draft",
      publicationNumber: 0,
    },
  ]);
  await sourceDb.collection("reportcards").insertMany(
    children.map((s, n) => ({
      _id: cardIds[n],
      schoolId,
      studentId: s._id,
      examinationId: examId,
      publication: 1,
      createdAt: new Date(),
      snapshot: {
        examinationName: "Published Exam",
        studentName: s.firstName,
        overallGrade: "A",
        overallAverageHundredths: 9000,
        subjectAverages: { private: 123 },
      },
    })),
  );
  const homeworkId = id(),
    noticeId = id(),
    attachmentId = id();
  const attachmentData = Buffer.from("Authorized homework attachment");
  await sourceDb.collection("homeworkattachments").insertOne({
    _id: attachmentId,
    schoolId,
    homeworkId,
    name: "chapter.txt",
    contentType: "text/plain",
    bytes: attachmentData.length,
    sha256: createHash("sha256").update(attachmentData).digest("hex"),
    data: attachmentData,
  });
  await sourceDb.collection("homeworkassignments").insertMany([
    {
      _id: homeworkId,
      schoolId,
      staffId,
      sessionId,
      termId,
      classId,
      subjectId,
      arm: "",
      title: "Published homework",
      instructions: "Read the chapter",
      deadline: new Date(Date.now() + 86400000),
      status: "published",
      cohortIds: [children[0]._id],
      attachments: [attachmentId],
      revision: 1,
      maxScore: 10,
      allowLate: true,
      teacherName: "Teacher",
      publishedAt: new Date(),
    },
    {
      _id: id(),
      schoolId,
      staffId,
      sessionId,
      termId,
      classId,
      subjectId,
      title: "PRIVATE-DRAFT-HOMEWORK",
      instructions: "Private",
      status: "draft",
      cohortIds: [],
      attachments: [],
    },
  ]);
  await sourceDb.collection("announcements").insertOne({
    _id: noticeId,
    schoolId,
    title: "School notice",
    body: "Welcome",
    priority: "normal",
    scope: "school",
    recipientRoles: ["parent", "student"],
    status: "published",
    revision: 1,
    authorRole: "school_admin",
    authorName: "Owner",
    publishAt: new Date(Date.now() - 10000),
    expiresAt: null,
  });
  await sourceDb.collection("timetableentries").insertOne({
    _id: id(),
    schoolId,
    sessionId,
    termId,
    classId,
    subjectId,
    staffId,
    arm: "",
    kind: "lesson",
    day: 1,
    period: "First lesson",
    startMinute: 540,
    endMinute: 600,
    status: "active",
    revision: 1,
  });
  const peer = {
    schoolId: String(schoolId),
    schoolCode: school.schoolCode,
    sourceId: randomUUID(),
    key: randomBytes(32).toString("base64"),
  };
  return {
    school,
    owner,
    parent,
    pupils,
    children,
    sessionId,
    termId,
    classId,
    subjectId,
    staffId,
    guardianId,
    invoiceIds,
    examId,
    cardIds,
    homeworkId,
    attachmentId,
    noticeId,
    peer,
  };
}
before(
  async () => {
    mongo = await MongoMemoryReplSet.create({
      replSet: { count: 1 },
      instanceOpts: [{ launchTimeout: 60000 }],
    });
    await mongoose.connect(mongo.getUri("cloud_source"));
    await initializeDatabase();
    client = new mongoose.mongo.MongoClient(mongo.getUri());
    await client.connect();
    sourceDb = client.db("cloud_source");
    receiverDb = client.db("cloud_receiver");
    a = await fixture("Alpha");
    b = await fixture("Beta");
    sourceConfig = {
      ...base,
      CLOUD_SYNC_MODE: "source",
      CLOUD_SYNC_URL: "https://portal.example.test",
      CLOUD_SYNC_PEERS: [a.peer, b.peer],
    };
    receiverConfig = {
      ...base,
      CLOUD_SYNC_MODE: "receiver",
      CLOUD_SYNC_PEERS: [a.peer, b.peer],
      SECURE_COOKIES: true,
    };
    receiver = new CloudSyncService(receiverConfig, { db: receiverDb });
    source = new CloudSyncService(sourceConfig, {
      db: sourceDb,
      transport: async (_url, p) => {
        deliveries++;
        savedPacket = p;
        return receiver.receive(p);
      },
    });
    app = createApp(sourceConfig, { cloudSync: source });
  },
  { timeout: 120000 },
);
after(async () => {
  await mongoose.disconnect();
  await client?.close();
  await mongo?.stop();
});

test("cloud configuration defaults off and rejects unsafe origins, duplicate keys and insecure receiver settings", () => {
  assert.equal(readCloudConfig({}).CLOUD_SYNC_MODE, "off");
  for (const url of [
    "http://cloud.example",
    "https://127.0.0.1",
    "https://cloud.local",
    "https://user:pass@cloud.example",
    "https://cloud.example/path",
    "https://cloud.example?secret=bad",
  ])
    assert.throws(() => cloudUrl(url));
  for (const address of [
    "127.0.0.1",
    "10.0.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "192.168.1.1",
    "100.64.0.1",
    "::1",
    "224.0.0.1",
  ])
    assert.equal(publicIPv4(address), false);
  assert.equal(publicIPv4("93.184.216.34"), true);
  assert.throws(() =>
    readCloudConfig({
      CLOUD_SYNC_MODE: "source",
      CLOUD_SYNC_URL: "https://cloud.example",
      CLOUD_SYNC_PEERS: JSON.stringify([
        a.peer,
        { ...b.peer, key: a.peer.key },
      ]),
    }),
  );
  assert.throws(() =>
    readConfig({
      MONGODB_URI: "mongodb://127.0.0.1/test",
      JWT_SECRET: base.JWT_SECRET,
      FRONTEND_ORIGIN: "http://localhost",
      CLOUD_SYNC_MODE: "receiver",
      CLOUD_SYNC_PEERS: JSON.stringify([a.peer]),
    }),
  );
});
test("encrypted packets authenticate tenant, source, ordering metadata and ciphertext", () => {
  const packet = sealSnapshot(a.peer, 0, "private snapshot");
  assert.equal(openSnapshot(receiverConfig, packet).data, "private snapshot");
  assert(!JSON.stringify(packet).includes("private snapshot"));
  for (const change of [
    { schoolId: b.peer.schoolId },
    { schoolCode: b.peer.schoolCode },
    { sourceId: randomUUID() },
    { base: 3 },
    { tag: "00".repeat(16) },
    { data: Buffer.from("tampered").toString("base64") },
  ])
    assert.throws(() => openSnapshot(receiverConfig, { ...packet, ...change }));
  assert.throws(
    () => sealSnapshot(a.peer, 0, Buffer.alloc(MAX_SNAPSHOT + 1)),
    (e) => e.status === 413,
  );
});
test("cloud transport rejects DNS rebinding/private destinations before network access", async () => {
  for (const addresses of [
    [{ address: "127.0.0.1" }],
    [{ address: "93.184.216.34" }, { address: "10.0.0.2" }],
    [],
  ])
    await assert.rejects(
      sendPacket("https://portal.example.test", {}, async () => addresses),
      (e) => e.status === 400,
    );
  await assert.rejects(
    sendPacket("https://portal.example.test", {}, () => new Promise(() => {})),
    /DNS resolution timed out/,
  );
});
test("portal projection excludes admin credentials, private files, staff personal data and drafts", async () => {
  const payload = await portalProjection(a.school._id, null, sourceDb),
    text = EJSON.stringify(payload);
  validateProjection(payload, a.peer);
  assert(payload.User.every((u) => ["parent", "student"].includes(u.role)));
  assert(!text.includes(a.owner.email));
  for (const secret of [
    "PRIVATE-ADDRESS",
    "PRIVATE-OCCUPATION",
    "DO-NOT-SYNC-STAFF-ADDRESS",
    "PRIVATE-DRAFT-EXAM",
    "PRIVATE-DRAFT-HOMEWORK",
    "backupOwnerId",
  ])
    assert(!text.includes(secret), secret);
  assert.equal(Object.keys(payload).length, Object.keys(cloudFields).length);
  for (const rows of Object.values(payload))
    assert(
      rows.every((r) => !r.schoolId || String(r.schoolId) === a.peer.schoolId),
    );
});
test("cloud projections preserve individual/class restrictions and exclude private or staff-only audiences", async () => {
  const original = await sourceDb
    .collection("announcements")
    .findOne({ _id: a.noticeId });
  const target = clone(original),
    staffOnly = clone(original),
    privateMessage = clone(original);
  target._id = id();
  target.title = "ONE-CLOUD-RECIPIENT";
  target.recipientIds = [a.pupils[0]._id];
  target.targetClassIds = [a.classId];
  staffOnly._id = id();
  staffOnly.title = "DO-NOT-SYNC-INDIVIDUAL";
  staffOnly.recipientIds = [a.owner._id];
  privateMessage._id = id();
  privateMessage.title = "DO-NOT-SYNC-OWNER-MESSAGE";
  privateMessage.privateOwner = true;
  await sourceDb
    .collection("announcements")
    .insertMany([target, staffOnly, privateMessage]);
  try {
    const payload = await portalProjection(a.school._id, null, sourceDb);
    validateProjection(payload, a.peer);
    const row = payload.Announcement.find(
      (r) => String(r._id) === String(target._id),
    );
    assert(row);
    assert.deepEqual(row.recipientIds.map(String), [String(a.pupils[0]._id)]);
    assert.deepEqual(row.targetClassIds.map(String), [String(a.classId)]);
    assert(
      !payload.Announcement.some((r) =>
        [String(staffOnly._id), String(privateMessage._id)].includes(
          String(r._id),
        ),
      ),
    );
    row.authorRole = "super_admin";
    assert.throws(
      () => validateProjection(payload, a.peer),
      (e) => e.status === 403,
    );
  } finally {
    await sourceDb.collection("announcements").deleteMany({
      _id: { $in: [target._id, staffOnly._id, privateMessage._id] },
    });
  }
});
test("local cloud controls require designated owner, current password, trusted origin and completed setup", async () => {
  const route = "/api/cloud-sync/settings";
  await request(app)
    .post(route)
    .set("Origin", base.FRONTEND_ORIGIN)
    .send({ enabled: true, currentPassword: password })
    .expect(401);
  await request(app)
    .post(route)
    .set("Cookie", cookie(a.owner))
    .send({ enabled: true, currentPassword: password })
    .expect(403);
  await request(app)
    .post(route)
    .set("Origin", base.FRONTEND_ORIGIN)
    .set("Cookie", cookie(a.parent))
    .send({ enabled: true, currentPassword: password })
    .expect(403);
  await request(app)
    .post(route)
    .set("Origin", base.FRONTEND_ORIGIN)
    .set("Cookie", cookie(a.owner))
    .send({ enabled: true, currentPassword: "wrong" })
    .expect(403);
  await User.updateOne(
    { _id: a.owner._id },
    { $set: { mustChangePassword: true } },
  );
  await request(app)
    .get("/api/cloud-sync/status")
    .set("Cookie", cookie(a.owner))
    .expect(403);
  await User.updateOne(
    { _id: a.owner._id },
    { $set: { mustChangePassword: false } },
  );
  const other = await User.create({
    name: "Other admin",
    email: "other-admin@test.example",
    role: "school_admin",
    schoolId: a.school._id,
    passwordHash: a.owner.passwordHash,
  });
  await request(app)
    .get("/api/cloud-sync/status")
    .set("Cookie", cookie(other))
    .expect(403);
  assert.equal((await source.push(a.peer.schoolId)).enabled, false);
  assert.equal(deliveries, 0);
  await request(app)
    .post(route)
    .set("Origin", base.FRONTEND_ORIGIN)
    .set("Cookie", cookie(a.owner))
    .send({ enabled: true, currentPassword: password })
    .expect(200);
});
test("receiver refuses adopting an existing school database", async () => {
  const wrong = new CloudSyncService(receiverConfig, { db: sourceDb });
  await assert.rejects(wrong.receiverReady(), (e) => e.status === 409);
});
test("durable outbox replays the exact packet after a lost acknowledgement and process restart", async () => {
  let first;
  const uncertain = new CloudSyncService(sourceConfig, {
    db: sourceDb,
    transport: async (_url, packet) => {
      first = packet;
      await receiver.receive(packet);
      throw new Error("connection lost after commit");
    },
  });
  const failed = await uncertain.push(a.peer.schoolId, true);
  assert.equal(failed.status, "retrying");
  assert.equal(failed.revision, 0);
  assert.equal(failed.pending, true);
  const pending = (await source.state.findOne({ _id: a.peer.schoolId }))
    .pending;
  assert.equal(packetHash(first), packetHash(pending));
  assert(!JSON.stringify(pending).includes(password));
  await sourceDb
    .collection("invoices")
    .updateOne(
      { _id: a.invoiceIds[0] },
      { $set: { balanceMinor: 0, paidMinor: 1000 } },
    );
  const restarted = new CloudSyncService(sourceConfig, {
    db: sourceDb,
    transport: async (_url, packet) => {
      assert.deepEqual(packet, first);
      savedPacket = packet;
      return receiver.receive(packet);
    },
  });
  const done = await restarted.push(a.peer.schoolId, true);
  assert.equal(done.revision, 1);
  assert.equal(done.pending, false);
  assert.equal(
    await receiverDb
      .collection("students")
      .countDocuments({ schoolId: a.school._id }),
    2,
  );
  assert.equal(
    (await receiverDb.collection("invoices").findOne({ _id: a.invoiceIds[0] }))
      .balanceMinor,
    1000,
    "pending retry does not silently capture newer data",
  );
});
test("concurrent workers share a lease and publish just one next revision", async () => {
  let calls = 0;
  const worker = new CloudSyncService(sourceConfig, {
    db: sourceDb,
    transport: async (_url, packet) => {
      calls++;
      await new Promise((r) => setTimeout(r, 30));
      savedPacket = packet;
      return receiver.receive(packet);
    },
  });
  await Promise.all([
    worker.push(a.peer.schoolId, true),
    worker.push(a.peer.schoolId, true),
  ]);
  assert.equal(calls, 1);
  assert.equal((await source.status(a.peer.schoolId)).revision, 2);
  assert.equal(
    (await receiverDb.collection("invoices").findOne({ _id: a.invoiceIds[0] }))
      .balanceMinor,
    0,
  );
});
test("out-of-order packets, changed replay contents and source identities cannot overwrite cloud data", async () => {
  const before = await receiverDb
    .collection("_cloudSyncReplica")
    .findOne({ _id: a.peer.schoolId });
  const payload = await portalProjection(a.school._id, null, sourceDb);
  for (const packet of [
    sealSnapshot(a.peer, 0, EJSON.stringify(payload)),
    sealSnapshot(a.peer, before.revision + 1, EJSON.stringify(payload)),
    sealSnapshot(
      { ...a.peer, sourceId: randomUUID() },
      before.revision,
      EJSON.stringify(payload),
    ),
  ])
    await assert.rejects(receiver.receive(packet), (e) =>
      [403, 409].includes(e.status),
    );
  const after = await receiverDb
    .collection("_cloudSyncReplica")
    .findOne({ _id: a.peer.schoolId });
  assert.equal(after.digest, before.digest);
});
test("foreign school records and reference smuggling fail before any import", async () => {
  const payload = await portalProjection(b.school._id, null, sourceDb);
  const bad = clone(payload);
  bad.Student[0].schoolId = a.school._id;
  await assert.rejects(
    receiver.receive(sealSnapshot(b.peer, 0, EJSON.stringify(bad))),
    (e) => e.status === 403,
  );
  const ref = clone(payload);
  ref.Student[0].classId = a.classId;
  await assert.rejects(
    receiver.receive(sealSnapshot(b.peer, 0, EJSON.stringify(ref))),
    (e) => e.status === 400,
  );
  assert.equal(
    await receiverDb
      .collection("schools")
      .countDocuments({ _id: b.school._id }),
    0,
  );
});
test("receiver transactions roll back all tenant changes on a unique-account collision", async () => {
  await receiverDb
    .collection("users")
    .createIndex({ email: 1 }, { unique: true });
  const payload = await portalProjection(b.school._id, null, sourceDb);
  payload.User[0].email = a.parent.email;
  await assert.rejects(
    receiver.receive(sealSnapshot(b.peer, 0, EJSON.stringify(payload))),
    (e) => e.code === 11000,
  );
  assert.equal(
    await receiverDb
      .collection("schools")
      .countDocuments({ _id: b.school._id }),
    0,
  );
  assert.equal(
    await receiverDb
      .collection("students")
      .countDocuments({ schoolId: b.school._id }),
    0,
  );
  assert.equal(
    await receiverDb
      .collection("_cloudSyncReplica")
      .countDocuments({ _id: b.peer.schoolId }),
    0,
  );
  await source.setEnabled(b.owner, true);
  await source.push(b.peer.schoolId, true);
  assert.equal(await receiverDb.collection("schools").countDocuments(), 2);
});
test("unaccepted expired packets fail; exact retries never extend remote freshness", async () => {
  const payload = await portalProjection(a.school._id, null, sourceDb),
    current = await receiverDb
      .collection("_cloudSyncReplica")
      .findOne({ _id: a.peer.schoolId });
  await assert.rejects(
    receiver.receive(
      sealSnapshot(
        a.peer,
        current.revision,
        EJSON.stringify(payload),
        new Date(Date.now() - MAX_AGE - 1000),
      ),
    ),
    (e) => e.status === 410,
  );
  await assert.rejects(
    receiver.receive(
      sealSnapshot(
        a.peer,
        current.revision,
        EJSON.stringify(payload),
        new Date(Date.now() + 60000),
      ),
    ),
    (e) => e.status === 400,
  );
  const replayBefore = await receiverDb
    .collection("_cloudSyncReplica")
    .findOne({ _id: savedPacket.schoolId });
  const ack = await receiver.receive(savedPacket);
  assert.equal(ack.revision, replayBefore.revision);
  assert.equal(
    (
      await receiverDb
        .collection("_cloudSyncReplica")
        .findOne({ _id: savedPacket.schoolId })
    ).capturedAt.getTime(),
    replayBefore.capturedAt.getTime(),
  );
});
test("expired unapplied batches recapture at the same sequence before advancing", async () => {
  const before = (await source.status(b.peer.schoolId)).revision;
  const old = new CloudSyncService(sourceConfig, {
    db: sourceDb,
    now: () => new Date(Date.now() - MAX_AGE - 10000),
    transport: (_url, p) => receiver.receive(p),
  });
  const expired = await old.push(b.peer.schoolId, true);
  assert.equal(expired.revision, before);
  assert.equal(expired.pending, false);
  assert.equal(expired.lastError, "EXPIRED_SNAPSHOT");
  const fresh = await source.push(b.peer.schoolId, true);
  assert.equal(fresh.revision, before + 1);
  assert.equal(fresh.pending, false);
});
test("automatic reconnection acknowledges an old accepted packet then immediately publishes a fresh copy", async () => {
  const before = (await source.status(b.peer.schoolId)).revision;
  const oldTime = new Date();
  const reconnectTime = new Date(+oldTime + MAX_AGE + 10000);
  const oldReceiver = new CloudSyncService(receiverConfig, {
    db: receiverDb,
    now: () => oldTime,
  });
  const offline = new CloudSyncService(sourceConfig, {
    db: sourceDb,
    now: () => oldTime,
    transport: async (_url, packet) => {
      await oldReceiver.receive(packet);
      throw Error("Acknowledgement lost");
    },
  });
  const queued = await offline.push(b.peer.schoolId, true);
  assert.equal(queued.pending, true);
  assert.equal(queued.revision, before);
  const packets = [];
  const freshReceiver = new CloudSyncService(receiverConfig, {
    db: receiverDb,
    now: () => reconnectTime,
  });
  const reconnected = new CloudSyncService(
    { ...sourceConfig, CLOUD_SYNC_PEERS: [b.peer] },
    {
      db: sourceDb,
      now: () => reconnectTime,
      transport: async (_url, packet) => {
        packets.push(packet);
        return freshReceiver.receive(packet);
      },
    },
  );
  const stop = reconnected.start();
  await stop();
  const fresh = await reconnected.status(b.peer.schoolId);
  assert.equal(packets.length, 2);
  savedPacket = packets[1];
  assert.equal(packets[0].capturedAt, oldTime.toISOString());
  assert.equal(fresh.revision, before + 2);
  assert.equal(fresh.pending, false);
  assert.equal(fresh.refreshDue, false);
  assert.equal(
    (await freshReceiver.replicaStatus(b.peer.schoolId)).stale,
    false,
  );
  // Restore the fixture clock for subsequent independent transport checks.
  await receiverDb
    .collection("_cloudSyncReplica")
    .updateOne(
      { _id: b.peer.schoolId },
      { $set: { capturedAt: new Date(), appliedAt: new Date() } },
    );
});
test("invalid acknowledgements retain pending packets and backoff; disabling preserves LAN records", async () => {
  const badAck = new CloudSyncService(sourceConfig, {
    db: sourceDb,
    transport: async () => ({
      revision: 999,
      packetId: randomUUID(),
      digest: "bad",
    }),
  });
  const status = await badAck.push(b.peer.schoolId, true);
  assert.equal(status.pending, true);
  assert.equal(status.status, "retrying");
  assert(status.nextAttempt > new Date());
  const count = await sourceDb.collection("students").countDocuments();
  await source.setEnabled(b.owner, false);
  const attempts = (await source.status(b.peer.schoolId)).attempts;
  await source.push(b.peer.schoolId, true);
  assert.equal((await source.status(b.peer.schoolId)).attempts, attempts);
  assert.equal(await sourceDb.collection("students").countDocuments(), count);
});
test("revision conflicts halt background and manual retries without overwriting either side", async () => {
  await source.setEnabled(b.owner, true);
  let calls = 0;
  const conflict = new CloudSyncService(sourceConfig, {
    db: sourceDb,
    transport: async () => {
      calls++;
      const e = new Error("conflict");
      e.status = 409;
      throw e;
    },
  });
  const before = await receiverDb
    .collection("_cloudSyncReplica")
    .findOne({ _id: b.peer.schoolId });
  const status = await conflict.push(b.peer.schoolId, true);
  assert.equal(status.status, "conflict");
  assert.equal(status.lastError, "CLOUD_CONFLICT");
  await conflict.push(b.peer.schoolId);
  await conflict.push(b.peer.schoolId, true);
  assert.equal(calls, 1);
  assert.equal(
    (
      await receiverDb
        .collection("_cloudSyncReplica")
        .findOne({ _id: b.peer.schoolId })
    ).digest,
    before.digest,
  );
  await source.setEnabled(b.owner, false);
});
test("foreign record IDs cannot replace another tenant even when all packet school fields match", async () => {
  const payload = await portalProjection(b.school._id, null, sourceDb);
  const old = payload.Guardian[0]._id;
  payload.Guardian[0]._id = a.guardianId;
  for (const row of [...payload.User, ...payload.StudentGuardian])
    if (String(row.guardianId) === String(old)) row.guardianId = a.guardianId;
  const current = await receiverDb
    .collection("_cloudSyncReplica")
    .findOne({ _id: b.peer.schoolId });
  await assert.rejects(
    receiver.receive(
      sealSnapshot(b.peer, current.revision, EJSON.stringify(payload)),
    ),
    (e) => e.status === 409,
  );
  assert.equal(
    String(
      (await receiverDb.collection("guardians").findOne({ _id: a.guardianId }))
        .schoolId,
    ),
    a.peer.schoolId,
  );
});
test("changed frontend modules transform without a production or installer build", async () => {
  for (const file of [
    "App.jsx",
    "pages/CloudSync.jsx",
    "context/CloudAccessContext.jsx",
    "pages/Homework.jsx",
    "pages/Announcements.jsx",
    "components/Layout.jsx",
    "components/OwnerMessages.jsx",
  ]) {
    const result = await transform(
      await fs.readFile(
        new URL(`../../frontend/src/${file}`, import.meta.url),
        "utf8",
      ),
      { loader: "jsx", jsx: "automatic", format: "esm" },
    );
    assert(result.code.length > 0);
  }
});
test("remote API reuses portal authentication with secure cookies and denies administration and writes", async () => {
  await mongoose.disconnect();
  await mongoose.connect(mongo.getUri("cloud_receiver"));
  await initializeDatabase();
  remote = createApp(receiverConfig, { cloudSync: receiver });
  await request(remote)
    .post("/api/cloud-sync/receive")
    .send(savedPacket)
    .expect(200);
  const login = await request(remote)
    .post("/api/auth/parent-login")
    .set("Origin", base.FRONTEND_ORIGIN)
    .send({ email: a.parent.email, password })
    .expect(200);
  assert(login.headers["set-cookie"][0].includes("Secure"));
  assert(login.headers["set-cookie"][0].includes("HttpOnly"));
  await request(remote)
    .post("/api/auth/school-login")
    .set("Origin", base.FRONTEND_ORIGIN)
    .send({ email: a.owner.email, password })
    .expect(403);
  await request(remote)
    .get("/api/school/reports")
    .set("Cookie", cookie(a.parent))
    .expect(403);
  for (const path of [
    "/api/student/homework/" + a.homeworkId + "/submission",
    "/api/student/announcements/" + a.noticeId + "/read",
    "/api/auth/change-password",
  ])
    await request(remote)
      .post(path)
      .set("Origin", base.FRONTEND_ORIGIN)
      .set("Cookie", cookie(a.pupils[0]))
      .send({})
      .expect(403);
  await request(remote).get("/api/parent/children").expect(401);
});
test("remote parent links, siblings, foreign tenants, homework and timetables retain existing guards", async () => {
  const own = await request(remote)
    .get("/api/parent/children")
    .set("Cookie", cookie(a.parent))
    .expect(200);
  assert.deepEqual(
    own.body.children.map((c) => c._id),
    [String(a.children[0]._id)],
  );
  for (const child of [a.children[1], b.children[0]])
    await request(remote)
      .get(`/api/parent/children/${child._id}/dashboard`)
      .set("Cookie", cookie(a.parent))
      .expect(404);
  await request(remote)
    .get(`/api/student/homework/${a.homeworkId}`)
    .set("Cookie", cookie(b.pupils[0]))
    .expect(404);
  await request(remote)
    .get(`/api/student/homework/${a.homeworkId}`)
    .set("Cookie", cookie(a.pupils[0]))
    .expect(200);
  const timetable = await request(remote)
    .get("/api/student/timetable")
    .query({ sessionId: String(a.sessionId), termId: String(a.termId) })
    .set("Cookie", cookie(a.pupils[0]))
    .expect(200);
  assert.equal(timetable.body.records.length, 1);
  assert.equal(timetable.body.records[0].period, "First lesson");
  const notices = await request(remote)
    .get("/api/student/announcements")
    .set("Cookie", cookie(a.pupils[0]))
    .expect(200);
  assert.equal(notices.body.records.length, 1);
});
test("synchronized payment unlocking preserves per-child fee clearance and published card rules", async () => {
  const first = await request(remote)
    .get(`/api/student/report-cards/${a.cardIds[0]}`)
    .set("Cookie", cookie(a.pupils[0]))
    .expect(200);
  assert.equal(first.body.card.snapshot.overallGrade, "A");
  assert.equal(first.body.card.snapshot.subjectAverages, undefined);
  await request(remote)
    .get(`/api/student/report-cards/${a.cardIds[1]}`)
    .set("Cookie", cookie(a.pupils[1]))
    .expect(403);
  await request(remote)
    .get(`/api/student/report-cards/${b.cardIds[0]}`)
    .set("Cookie", cookie(a.pupils[0]))
    .expect(404);
});
test("synced attachment bytes retain authorization and integrity checks", async () => {
  const file = await request(remote)
    .get(`/api/student/homework/${a.homeworkId}/files/${a.attachmentId}`)
    .set("Cookie", cookie(a.pupils[0]))
    .expect(200);
  assert.equal(file.text, "Authorized homework attachment");
  assert.equal(file.headers["x-content-type-options"], "nosniff");
  await request(remote)
    .get(`/api/student/homework/${a.homeworkId}/files/${a.attachmentId}`)
    .set("Cookie", cookie(b.pupils[0]))
    .expect(404);
  const payload = await portalProjection(a.school._id, null, sourceDb);
  payload.HomeworkAttachment[0].sha256 = "00".repeat(32);
  const current = await receiverDb
    .collection("_cloudSyncReplica")
    .findOne({ _id: a.peer.schoolId });
  await assert.rejects(
    receiver.receive(
      sealSnapshot(a.peer, current.revision, EJSON.stringify(payload)),
    ),
    (e) => e.status === 400,
  );
});
test("fresh snapshots revoke links and sessions; stale or unpaired replicas fail closed", async () => {
  const own = await request(remote)
    .get("/api/cloud-sync/replica")
    .set("Cookie", cookie(a.parent))
    .expect(200);
  assert.equal(own.body.paired, true);
  assert.equal(own.body.stale, false);
  assert.equal(own.body.schoolId, a.peer.schoolId);
  assert.equal(own.body.sourceId, undefined);
  assert.equal(own.body.key, undefined);
  await request(remote).get("/api/cloud-sync/replica").expect(401);
  await request(remote)
    .get("/api/cloud-sync/replica")
    .query({ schoolId: b.peer.schoolId })
    .set("Cookie", cookie(a.parent))
    .expect(400);
  const license = await request(remote)
    .get("/api/licenses/status")
    .set("Cookie", cookie(a.parent))
    .expect(200);
  assert.equal(license.body.readOnly, true);
  assert.equal(license.body.onlineActivation, false);
  assert.equal(license.body.installationId, undefined);
  assert.equal(license.body.state, "unmanaged");
  await sourceDb
    .collection("studentguardians")
    .updateOne(
      { schoolId: a.school._id, studentId: a.children[0]._id },
      { $set: { portalVerified: false } },
    );
  await sourceDb
    .collection("users")
    .updateOne({ _id: a.pupils[0]._id }, { $inc: { sessionVersion: 1 } });
  await source.push(a.peer.schoolId, true);
  await request(remote)
    .get(`/api/parent/children/${a.children[0]._id}/dashboard`)
    .set("Cookie", cookie(a.parent))
    .expect(404);
  await request(remote)
    .get("/api/student/dashboard")
    .set("Cookie", cookie(a.pupils[0]))
    .expect(401);
  await receiverDb
    .collection("_cloudSyncReplica")
    .updateOne(
      { _id: a.peer.schoolId },
      { $set: { capturedAt: new Date(Date.now() - MAX_AGE - 1) } },
    );
  await request(remote)
    .get("/api/parent/children")
    .set("Cookie", cookie(a.parent))
    .expect(503);
  const stale = await request(remote)
    .get("/api/cloud-sync/replica")
    .set("Cookie", cookie(a.parent))
    .expect(200);
  assert.equal(stale.body.stale, true);
  assert.equal(stale.body.maxAgeSeconds, MAX_AGE / 1000);
  const other = await request(remote)
    .get("/api/cloud-sync/replica")
    .set("Cookie", cookie(b.parent))
    .expect(200);
  assert.equal(other.body.schoolId, b.peer.schoolId);
  assert.equal(other.body.stale, false);
  await request(remote)
    .post("/api/auth/parent-login")
    .set("Origin", base.FRONTEND_ORIGIN)
    .send({ email: a.parent.email, password })
    .expect(503);
  const unpaired = createApp({ ...receiverConfig, CLOUD_SYNC_PEERS: [b.peer] });
  await request(unpaired)
    .get("/api/parent/children")
    .set("Cookie", cookie(a.parent))
    .expect(503);
  assert.equal(
    (await sourceDb.collection("students").findOne({ _id: a.children[0]._id }))
      .status,
    "active",
  );
});
