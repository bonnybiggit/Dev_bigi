import { newRecoveryKey } from "../src/services/cloudBackupProtocol.js";
import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import mongoose from "mongoose";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import request from "supertest";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { School, initializeSchoolCodes } from "../src/models/School.js";
import { User } from "../src/models/User.js";
import { initializeDatabase } from "../src/initializeDatabase.js";
import { createApp } from "../src/app.js";
import { TenantBackupService } from "../src/services/tenantBackups.js";
import {
  tenantModels,
  tenantFilter,
  sourceSelection,
  inventoryVersions,
} from "../src/services/tenantInventory.js";
import {
  inspectArchive,
  exportArchive,
} from "../src/services/backupArchive.js";
const password = "School-owner-password-2026!",
  passphrase = "Portable school archive recovery phrase!";
let mongo,
  folder,
  service,
  app,
  platform,
  a,
  b,
  ownerA,
  ownerB,
  ordinary,
  teacher,
  student,
  parent,
  archive,
  stage,
  sourceClient;
const config = {
  NODE_ENV: "test",
  JWT_SECRET: "tenant-backups-test-secret-32-characters",
  FRONTEND_ORIGIN: "http://localhost:5173",
  BACKUPS_ENABLED: false,
  DESKTOP_MODE: true,
  TENANT_BACKUP_RATE_LIMIT: 1000,
};
const ids = () =>
  Object.fromEntries(
    tenantModels.map((m) => [m.modelName, new mongoose.Types.ObjectId()]),
  );
const cookie = (user) =>
  `dev_bigi_session=${jwt.sign({ version: user.sessionVersion || 0 }, config.JWT_SECRET, { subject: String(user._id), issuer: "dev-bigi", audience: "dev-bigi-web", expiresIn: "1h" })}`;
const send = (method, url, body, user = ownerA) => {
  const client = request(app);
  return client[method]("/api/school-backups" + url)
    .set("Origin", config.FRONTEND_ORIGIN)
    .set("Cookie", cookie(user))
    .send(body);
};
const input = () => ({
  currentPassword: password,
  passphrase,
  schoolCode: a.schoolCode,
});
async function fixture(label, map) {
  const school = await School.create({
    _id: map.School,
    name: `${label} school`,
    city: "Lagos",
    country: "Nigeria",
    schoolType: "Primary",
    createdBy: platform._id,
    backupOwnerId: map.User,
  });
  const hash = await bcrypt.hash(password, 4);
  const owner = await User.create({
    _id: map.User,
    name: `${label} Owner`,
    email: `${label.toLowerCase()}-owner@tenant.test`,
    schoolId: school._id,
    role: "school_admin",
    passwordHash: hash,
  });
  for (const model of tenantModels) {
    if (["School", "User"].includes(model.modelName)) continue;
    const values = { _id: map[model.modelName], schoolId: school._id };
    function populate(schema, out) {
      schema.eachPath((key, type) => {
        if (
          key === "_id" ||
          key === "__v" ||
          key.includes(".") ||
          key === "schoolId"
        )
          return;
        const ref = type.options.ref || type.$embeddedSchemaType?.options.ref;
        if (ref) {
          out[key] = type.instance === "Array" ? [map[ref]] : map[ref];
          return;
        }
        if (!type.isRequired || type.defaultValue !== undefined) return;
        if (type.instance === "String")
          out[key] =
            type.enumValues?.find((v) => typeof v === "string") ||
            `${label}-${model.modelName}-${key}`;
        else if (type.instance === "Number") out[key] = 1;
        else if (type.instance === "Boolean") out[key] = true;
        else if (type.instance === "Date")
          out[key] = new Date("2026-01-01T00:00:00Z");
        else if (type.instance === "ObjectId") out[key] = map.User;
        else if (type.instance === "Buffer")
          out[key] = Buffer.from([0, 1, 2, 255]);
        else if (type.instance === "Array") out[key] = [];
        else out[key] = { note: `${label} historical snapshot` };
      });
    }
    populate(model.schema, values);
    if (model.modelName === "Attendance") {
      values.kind = "student";
      values.personId = map.Student;
    }
    if (model.modelName === "TeacherAudit") {
      values.staffId = map.Staff;
      values.actorId = map.User;
    }
    if (model.modelName === "StudentPortalAudit") {
      values.actorId = map.User;
      values.studentId = map.Student;
    }
    if (model.modelName === "FinanceAudit") {
      values.entityType = "invoice";
      values.entityId = map.Invoice;
    }
    if (model.modelName === "ReferenceReservation") {
      values.kind = "APP";
      values.targetId = map.AdmissionApplication;
      values.reference = `${label}/APP/2026/0001`;
    }
    if (model.modelName === "DocumentCounter") {
      values.kind = "APP";
      values.year = 2026;
      values.sequence = 99;
    }
    if (model.modelName === "Payment") values.methodId = "cash";
    if (model.modelName === "Announcement") {
      values.scope = "class";
      values.recipientRoles = ["student", "parent"];
    }
    if (model.modelName === "HomeworkAttachment") {
      values.name = "work.txt";
      values.contentType = "text/plain";
      values.data = Buffer.from(`${label} homework file`);
      values.bytes = values.data.length;
      values.sha256 = createHash("sha256").update(values.data).digest("hex");
    }
    if (model.modelName === "TimetableEntry") {
      values.startMinute = 480;
      values.endMinute = 520;
    }
    if (model.modelName === "StudentMedical")
      values.allergies = `${label} confidential allergy`;
    const record = new model(values);
    await record.validate();
    await model.collection.insertOne(record.toObject());
  }
  return { school, owner };
}
async function snapshot(schoolId) {
  const result = {};
  for (const model of tenantModels)
    result[model.collection.name] = (
      await model.collection
        .find(tenantFilter(model.collection.name, schoolId))
        .sort({ _id: 1 })
        .toArray()
    ).map((doc) => mongoose.mongo.BSON.serialize(doc).toString("hex"));
  return result;
}
before(
  async () => {
    mongo = await MongoMemoryReplSet.create({
      replSet: { count: 1 },
      instanceOpts: [{ launchTimeout: 60000 }],
    });
    folder = await fs.mkdtemp(path.join(os.tmpdir(), "tenant-backup-test-"));
    await mongoose.connect(mongo.getUri("tenant_shared"));
    await initializeDatabase();
    sourceClient = mongoose.connection.getClient();
    platform = await User.create({
      name: "Platform Owner",
      email: "platform@tenant.test",
      role: "super_admin",
      passwordHash: await bcrypt.hash(password, 4),
    });
    const one = await fixture("Alpha", ids()),
      two = await fixture("Beta", ids());
    a = one.school;
    ownerA = one.owner;
    b = two.school;
    ownerB = two.owner;
    ordinary = await User.create({
      name: "Ordinary Admin",
      email: "ordinary@tenant.test",
      schoolId: a._id,
      role: "school_admin",
      passwordHash: await bcrypt.hash(password, 4),
    });
    const staff = await mongoose.model("Staff").findOne({ schoolId: a._id }),
      pupil = await mongoose.model("Student").findOne({ schoolId: a._id });
    teacher = await User.create({
      name: "Teacher",
      email: "teacher@tenant.test",
      schoolId: a._id,
      role: "teacher",
      staffId: staff._id,
      passwordHash: await bcrypt.hash(password, 4),
    });
    student = await User.create({
      name: "Student",
      email: "student@tenant.test",
      schoolId: a._id,
      role: "student",
      studentId: pupil._id,
      passwordHash: await bcrypt.hash(password, 4),
    });
    const guardian = await mongoose
      .model("Guardian")
      .findOne({ schoolId: a._id });
    parent = await User.create({
      name: "Parent",
      email: "parent@tenant.test",
      schoolId: a._id,
      role: "parent",
      guardianId: guardian._id,
      passwordHash: await bcrypt.hash(password, 4),
    });
    await mongoose
      .model("StudentGuardian")
      .updateOne(
        { schoolId: a._id, guardianId: guardian._id, studentId: pupil._id },
        { $set: { portalVerified: true } },
      );
    await User.collection.updateOne(
      { _id: ownerA._id },
      { $set: { jwtProtected: "DO-NOT-EXPORT-MACHINE-SECRET" } },
    );
    await mongoose.connection.db
      .collection("_backupSettings")
      .insertOne({ _id: "secret", password: "PLATFORM-SECRET" });
    service = new TenantBackupService(config, { folder, client: sourceClient });
    app = createApp(config, { backups: null, tenantBackups: service });
  },
  { timeout: 120000 },
);
after(async () => {
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
  if (folder) await fs.rm(folder, { recursive: true, force: true });
});
test("permanent school codes are unique, immutable and backfilled without changing legacy identity", async () => {
  assert.notEqual(a.schoolCode, b.schoolCode);
  const before = a.schoolCode;
  await School.updateOne(
    { _id: a._id },
    { $set: { schoolCode: b.schoolCode } },
  );
  assert.equal((await School.findById(a._id)).schoolCode, before);
  await assert.rejects(
    School.collection.insertOne({
      ...a.toObject(),
      _id: new mongoose.Types.ObjectId(),
      name: "Duplicate code",
    }),
    (e) => e.code === 11000,
  );
  const id = new mongoose.Types.ObjectId();
  await School.collection.insertOne({
    _id: id,
    name: "Legacy",
    city: "Lagos",
    country: "Nigeria",
    schoolType: "Primary",
    createdBy: platform._id,
  });
  await initializeSchoolCodes();
  const legacy = await School.collection.findOne({ _id: id });
  assert(legacy.schoolCode.startsWith("SCH-"));
  await initializeSchoolCodes();
  assert.equal(
    (await School.collection.findOne({ _id: id })).schoolCode,
    legacy.schoolCode,
  );
  await School.collection.deleteOne({ _id: id });
});
test("only explicitly assigned active owners can access their own backup routes", async () => {
  for (const user of [ordinary, teacher, student, ownerB, platform])
    assert.equal((await send("get", `/${a.id}`, undefined, user)).status, 403);
  assert.equal((await send("get", `/${a.id}`, undefined, ownerA)).status, 200);
  const denied = await request(app)
    .put(`/api/schools/${b.id}/backup-owner`)
    .set("Origin", config.FRONTEND_ORIGIN)
    .set("Cookie", cookie(platform))
    .send({ ownerId: ownerA.id, currentPassword: password });
  assert.equal(denied.status, 400);
  const assigned = await request(app)
    .put(`/api/schools/${a.id}/backup-owner`)
    .set("Origin", config.FRONTEND_ORIGIN)
    .set("Cookie", cookie(platform))
    .send({ ownerId: ownerA.id, currentPassword: password });
  assert.equal(assigned.status, 200);
});
test("ownership transfer immediately revokes the former owner and rejects unsafe assignments", async () => {
  const assign = (ownerId, currentPassword = password, user = platform) =>
    request(app)
      .put(`/api/schools/${a.id}/backup-owner`)
      .set("Origin", config.FRONTEND_ORIGIN)
      .set("Cookie", cookie(user))
      .send({ ownerId, currentPassword });
  assert.equal((await assign(ordinary.id, "wrong password")).status, 403);
  assert.equal((await assign(ordinary.id, password, ownerA)).status, 403);
  await User.updateOne(
    { _id: ordinary._id },
    { $set: { mustChangePassword: true } },
  );
  assert.equal((await assign(ordinary.id)).status, 400);
  await User.updateOne(
    { _id: ordinary._id },
    { $set: { mustChangePassword: false, isActive: false } },
  );
  assert.equal((await assign(ordinary.id)).status, 400);
  await User.updateOne({ _id: ordinary._id }, { $set: { isActive: true } });
  assert.equal((await assign(ordinary.id)).status, 200);
  assert.equal((await send("get", `/${a.id}`)).status, 403);
  assert.equal(
    (await send("get", `/${a.id}`, undefined, ordinary)).status,
    200,
  );
  assert.equal((await assign(ownerA.id)).status, 200);
  assert.equal(
    (await send("get", `/${a.id}`, undefined, ordinary)).status,
    403,
  );
  assert.equal((await School.findById(a._id)).schoolCode, a.schoolCode);
  assert.equal(
    await mongoose.connection.db
      .collection("_tenantBackupAudit")
      .countDocuments({
        schoolId: a._id,
        action: "backup_owner_assigned",
        ownerId: ordinary._id,
      }),
    1,
  );
});

test("encrypted export contains every inventoried school collection and no neighbours or platform secrets", async () => {
  const response = await send("post", `/${a.id}`, {
    currentPassword: password,
    passphrase,
  });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  archive = response.body.backup;
  const names = [],
    records = [];
  let current;
  const manifest = await inspectArchive(
    service.file(archive.id),
    passphrase,
    async (frame) => {
      if (frame.kind === "collection") {
        current = frame.descriptor.name;
        names.push(current);
      }
      if (frame.kind === "document")
        records.push([current, mongoose.mongo.BSON.deserialize(frame.data)]);
    },
  );
  assert.equal(names.length, tenantModels.length);
  assert.equal(manifest.schoolCode, a.schoolCode);
  assert.equal(manifest.scope, "school-v1");
  for (const [name, row] of records)
    assert.equal(String(name === "schools" ? row._id : row.schoolId), a.id);
  assert(!JSON.stringify(records).includes("PLATFORM-SECRET"));
  assert(!JSON.stringify(records).includes("DO-NOT-EXPORT-MACHINE-SECRET"));
  assert(
    !records.some(
      ([name, row]) => name === "users" && row.role === "super_admin",
    ),
  );
  assert(
    records.some(
      ([name, row]) =>
        name === "studentmedicals" && row.allergies.includes("Alpha"),
    ),
  );
  assert(
    records.some(
      ([name, row]) =>
        name === "schoollogos" &&
        Buffer.from(row.data.buffer || row.data).includes(255),
    ),
  );
  assert.equal(
    (
      await send(
        "post",
        `/${b.id}/${archive.id}/download`,
        { currentPassword: password },
        ownerB,
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await send(
        "post",
        `/${b.id}/${archive.id}/stage`,
        { ...input(), schoolCode: b.schoolCode },
        ownerB,
      )
    ).status,
    404,
  );
  const inspected = await send("post", `/${a.id}/${archive.id}/inspect`, {
    currentPassword: password,
    passphrase,
  });
  assert.equal(inspected.status, 200);
  assert(!JSON.stringify(inspected.body).includes("passwordHash"));
});
test("authorized archive inspection returns bounded read-only previews, metadata and no account secrets", async () => {
  const before = await snapshot(a._id),
    neighbour = await snapshot(b._id);
  const response = await send(
    "post",
    "/" + a.id + "/" + archive.id + "/inspect",
    { currentPassword: password, passphrase, preview: true },
  );
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const manifest = response.body.manifest;
  assert.equal(manifest.school.name, a.name);
  assert.equal(manifest.schoolCode, a.schoolCode);
  assert(manifest.bytes > 0);
  assert(Number.isFinite(Date.parse(manifest.createdAt)));
  assert.equal(
    manifest.totalRecords,
    manifest.collections.reduce((n, c) => n + c.count, 0),
  );
  assert(
    manifest.previews.students.length > 0 &&
      manifest.previews.students.length <= 5,
  );
  for (const name of [
    "users",
    "studentmedicals",
    "homeworkattachments",
    "schoollogos",
  ])
    assert(!Object.hasOwn(manifest.previews, name));
  assert(!JSON.stringify(manifest).includes("passwordHash"));
  assert(!JSON.stringify(manifest).includes("ownerPasswordHash"));
  const stored = await service.job(archive.id, a.id, ownerA);
  assert(!stored.manifest.previews);
  for (const user of [ordinary, teacher, student, parent, ownerB])
    assert.equal(
      (
        await send(
          "post",
          "/" + a.id + "/" + archive.id + "/inspect",
          { currentPassword: password, passphrase, preview: true },
          user,
        )
      ).status,
      403,
    );
  assert.deepEqual(await snapshot(a._id), before);
  assert.deepEqual(await snapshot(b._id), neighbour);
});

test("school schedule protects secrets, runs once, retains local archives on cloud failure and retries without duplicating", async () => {
  const scheduler = service.scheduler,
    previousProtect = scheduler.protect,
    previousNow = scheduler.now;
  let clock = new Date("2026-12-10T02:00:00Z");
  scheduler.now = () => clock;
  scheduler.protect = async (value, decode) =>
    decode
      ? Buffer.from(value.slice(5), "base64").toString()
      : "TEST:" + Buffer.from(value).toString("base64");
  const key = newRecoveryKey();
  let attempts = 0;
  const cloud = {
    owner: async () => ({ schoolCode: a.schoolCode }),
    machine: async () => ({ valid: true }),
    upload: async () => {
      attempts++;
      if (attempts === 1) throw Error("Offline");
      return { complete: true };
    },
  };
  try {
    const status = await scheduler.configure(
      a.id,
      ownerA,
      { enabled: true, time: "02:00", passphrase: key, cloud: true },
      cloud,
    );
    assert(status.enabled);
    assert(!JSON.stringify(status).includes(key));
    const row = await scheduler.rows.findOne({ _id: a.id });
    assert(row.protectedSecret && row.protectedSecret !== key);
    assert(!Object.hasOwn(row, "passphrase"));
    const before = await service.jobs.countDocuments({
      schoolId: a._id,
      kind: "scheduled",
    });
    await Promise.all([scheduler.tick(cloud), scheduler.tick(cloud)]);
    const failed = await scheduler.status(a.id, ownerA);
    assert(failed.lastBackupId);
    assert(failed.lastError);
    assert.equal(failed.lastCloudDate, null);
    assert.equal(
      await service.jobs.countDocuments({ schoolId: a._id, kind: "scheduled" }),
      before + 1,
    );
    clock = new Date(+clock + 360000);
    await scheduler.tick(cloud);
    assert.equal(
      (await scheduler.status(a.id, ownerA)).lastCloudDate,
      "2026-12-10",
    );
    assert.equal(
      await service.jobs.countDocuments({ schoolId: a._id, kind: "scheduled" }),
      before + 1,
    );
    const manifest = await service.inspect(
      service.file(failed.lastBackupId),
      key,
    );
    assert.equal(manifest.schoolId, a.id);
    assert.equal(
      (
        await send("post", "/" + a.id + "/schedule", {
          currentPassword: password,
          enabled: true,
          time: "bad",
          passphrase,
          cloud: false,
        })
      ).status,
      400,
    );
    assert.equal(
      (await send("get", "/" + a.id + "/schedule", undefined, ordinary)).status,
      403,
    );
    await scheduler.configure(a.id, ownerA, {
      enabled: false,
      time: "02:00",
      cloud: false,
    });
    assert(
      !Object.hasOwn(
        await scheduler.rows.findOne({ _id: a.id }),
        "protectedSecret",
      ),
    );
    await scheduler.configure(a.id, ownerA, {
      enabled: true,
      time: "02:00",
      passphrase,
      cloud: false,
    });
    await School.updateOne(
      { _id: a._id },
      { $set: { backupOwnerId: ordinary._id } },
    );
    clock = new Date(+clock + 86400000);
    await scheduler.tick();
    const revoked = await scheduler.rows.findOne({ _id: a.id });
    assert.equal(revoked.enabled, false);
    assert(!revoked.protectedSecret);
    assert(revoked.reconfigureRequired);
    await School.updateOne(
      { _id: a._id },
      { $set: { backupOwnerId: ownerA._id } },
    );
  } finally {
    await School.updateOne(
      { _id: a._id },
      { $set: { backupOwnerId: ownerA._id } },
    );
    scheduler.protect = previousProtect;
    scheduler.now = previousNow;
    await scheduler.rows.deleteOne({ _id: a.id });
  }
});

test("legacy inventory school archives can still be verified and staged after the homework upgrade", async () => {
  const selection = await sourceSelection(mongoose.connection.db, a._id);
  for (const version of [1, 2, 3, 4, 5]) {
    const legacy = {
      ...selection,
      names: selection.names.filter(
        (n) => (inventoryVersions[n] || 1) <= version,
      ),
      prepare: async (db, session, manifest) => {
        await selection.prepare(db, session, manifest);
        manifest.inventoryVersion = version;
      },
    };
    const file = path.join(folder, `legacy-${version}.schooltenant`);
    await exportArchive(
      mongoose.connection.db,
      sourceClient,
      file,
      passphrase,
      { format: "school-tenant-bson-v1" },
      legacy,
    );
    const response = await request(app)
      .post(`/api/school-backups/${a.id}/upload`)
      .set("Origin", config.FRONTEND_ORIGIN)
      .set("Cookie", cookie(ownerA))
      .set("Content-Type", "application/octet-stream")
      .send(await fs.readFile(file));
    assert.equal(response.status, 201, JSON.stringify(response.body));
    const result = await send(
      "post",
      `/${a.id}/${response.body.backup.id}/stage`,
      input(),
    );
    assert.equal(result.status, 201, JSON.stringify(result.body));
    assert.equal(result.body.stage.collections.length, legacy.names.length);
  }
});

test("foreign nested relationships and uninventoried school collections fail closed", async () => {
  const own = await mongoose.model("Student").findOne({ schoolId: a._id }),
    foreign = await mongoose.model("SchoolClass").findOne({ schoolId: b._id });
  const original = own.classId;
  await mongoose
    .model("Student")
    .collection.updateOne({ _id: own._id }, { $set: { classId: foreign._id } });
  await assert.rejects(
    service.create(a.id, passphrase, ownerA),
    (e) => e.status === 400,
  );
  await mongoose
    .model("Student")
    .collection.updateOne({ _id: own._id }, { $set: { classId: original } });
  await mongoose.connection.db
    .collection("_unreviewedSchoolData")
    .insertOne({ schoolId: a._id, secret: "must-not-omit" });
  await assert.rejects(
    service.create(a.id, passphrase, ownerA),
    (e) => e.status === 409,
  );
  await mongoose.connection.db.collection("_unreviewedSchoolData").drop();
});
test("staging rejects tampering, wrong passphrases/codes, foreign rows and platform namespaces", async () => {
  assert.equal(
    (
      await send("post", `/${a.id}/${archive.id}/stage`, {
        ...input(),
        passphrase: "incorrect archive passphrase",
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await send("post", `/${a.id}/${archive.id}/stage`, {
        ...input(),
        schoolCode: b.schoolCode,
      })
    ).status,
    403,
  );
  const baseManifest = await inspectArchive(
    service.file(archive.id),
    passphrase,
  );
  const fake = path.join(folder, "foreign.schooltenant");
  await exportArchive(mongoose.connection.db, sourceClient, fake, passphrase, {
    ...baseManifest,
    collections: undefined,
  });
  await assert.rejects(
    service.inspect(fake, passphrase),
    (e) => e.status === 400,
  );
  const bytes = await fs.readFile(service.file(archive.id)),
    corrupt = path.join(folder, "corrupt.schooltenant");
  bytes[bytes.length - 20] ^= 1;
  await fs.writeFile(corrupt, bytes);
  await assert.rejects(
    service.inspect(corrupt, passphrase),
    (e) => e.status === 400,
  );
  const response = await send("post", `/${a.id}/${archive.id}/stage`, input());
  assert.equal(response.status, 201, JSON.stringify(response.body));
  stage = response.body.stage;
  const staged = sourceClient.db("school_stage_" + stage.stageId);
  await staged
    .collection("students")
    .updateOne({}, { $set: { firstName: "tampered stage" } });
  assert.equal(
    (
      await send("post", `/${a.id}/${archive.id}/activate`, {
        ...input(),
        confirmation: "RESTORE SCHOOL",
        reason: "tamper rejection",
      })
    ).status,
    409,
  );
});
test("complete atomic school restoration retains IDs and counters, revokes sessions, and leaves the second school untouched", async () => {
  const second = await snapshot(b._id),
    original = await mongoose.model("Student").findOne({ schoolId: a._id });
  await mongoose
    .model("Student")
    .collection.updateOne(
      { _id: original._id },
      { $set: { firstName: "newer live edit" } },
    );
  await User.collection.updateOne(
    { _id: ownerA._id },
    { $set: { sessionVersion: 50 } },
  );
  ownerA.sessionVersion = 50;
  const response = await send("post", `/${a.id}/${archive.id}/stage`, input());
  assert.equal(response.status, 201, JSON.stringify(response.body));
  assert.equal(
    (await mongoose.model("Student").findById(original._id)).firstName,
    "newer live edit",
  );
  const activated = await send("post", `/${a.id}/${archive.id}/activate`, {
    ...input(),
    confirmation: "RESTORE SCHOOL",
    reason: "Restore archived Alpha records",
  });
  assert.equal(activated.status, 200, JSON.stringify(activated.body));
  assert(activated.body.recovery.preRestoreId);
  assert.equal(
    (await mongoose.model("Student").findById(original._id)).firstName,
    original.firstName,
  );
  assert.equal((await School.findById(a._id)).schoolCode, a.schoolCode);
  assert.equal(
    (await mongoose.model("DocumentCounter").findOne({ schoolId: a._id }))
      .sequence,
    99,
  );
  assert.deepEqual(await snapshot(b._id), second);
  assert(await User.findById(platform._id));
  assert.equal((await send("get", `/${a.id}`)).status, 401);
  const account = await User.findById(ownerA._id).select("+sessionVersion");
  assert(account.sessionVersion > 50);
  ownerA.sessionVersion = account.sessionVersion;
  const before = await service.job(
    activated.body.recovery.preRestoreId,
    a.id,
    ownerA,
  );
  const manifest = await inspectArchive(service.file(before._id), passphrase);
  assert.equal(manifest.scope, "school-v1");
});
test(
  "empty replacement recovery requires both archive secrets, prevents platform collisions and restores owner/teacher/student login offline",
  async () => {
    const bytes = await fs.readFile(service.file(archive.id));
    await mongoose.disconnect();
    await mongoose.connect(mongo.getUri("replacement"));
    for (const model of tenantModels) {
      await model.createCollection();
      await model.createIndexes();
    }
    const temporary = await User.create({
      name: "Temporary Owner",
      email: "temporary@replacement.test",
      role: "super_admin",
      passwordHash: await bcrypt.hash(password, 4),
    });
    service = new TenantBackupService(config, {
      folder: path.join(folder, "replacement"),
    });
    app = createApp(config, { backups: null, tenantBackups: service });
    const uploaded = await request(app)
      .post("/api/school-backups/replacement/upload")
      .set("Origin", config.FRONTEND_ORIGIN)
      .set("Cookie", cookie(temporary))
      .set("Content-Type", "application/octet-stream")
      .send(bytes);
    assert.equal(uploaded.status, 201, JSON.stringify(uploaded.body));
    const id = uploaded.body.backup.id;
    assert.equal(
      (
        await send(
          "post",
          `/replacement/${id}/inspect`,
          {
            currentPassword: password,
            passphrase,
            archiveOwnerPassword: "wrong",
          },
          temporary,
        )
      ).status,
      403,
    );
    const inspected = await send(
      "post",
      `/replacement/${id}/inspect`,
      { currentPassword: password, passphrase, archiveOwnerPassword: password },
      temporary,
    );
    assert.equal(inspected.status, 200);
    assert.equal(inspected.body.manifest.schoolCode, a.schoolCode);
    assert(!JSON.stringify(inspected.body).includes("passwordHash"));
    const restore = { ...input(), archiveOwnerPassword: password };
    assert.equal(
      (
        await send(
          "post",
          `/replacement/${id}/stage`,
          { ...restore, archiveOwnerPassword: "wrong" },
          temporary,
        )
      ).status,
      403,
    );
    const staged = await send(
      "post",
      `/replacement/${id}/stage`,
      restore,
      temporary,
    );
    assert.equal(staged.status, 201, JSON.stringify(staged.body));
    assert.equal(await School.countDocuments(), 0);
    await User.collection.updateOne(
      { _id: temporary._id },
      { $set: { email: ownerA.email } },
    );
    const activation = {
      ...restore,
      confirmation: "RESTORE SCHOOL",
      reason: "Replacement laptop offline recovery",
    };
    assert.equal(
      (await send("post", `/replacement/${id}/activate`, activation, temporary))
        .status,
      409,
    );
    assert.equal(await School.countDocuments(), 0);
    await User.collection.updateOne(
      { _id: temporary._id },
      { $set: { email: temporary.email } },
    );
    const result = await send(
      "post",
      `/replacement/${id}/activate`,
      activation,
      temporary,
    );
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(await School.countDocuments(), 1);
    assert(await User.findById(temporary._id));
    assert.equal(await School.findById(b._id), null);
    for (const [route, email] of [
      ["school-login", ownerA.email],
      ["teacher-login", teacher.email],
      ["parent-login", parent.email],
    ]) {
      const login = await request(app)
        .post(`/api/auth/${route}`)
        .set("Origin", config.FRONTEND_ORIGIN)
        .send({ email, password });
      assert.equal(login.status, 200, JSON.stringify(login.body));
    }
    const pupil = await mongoose.model("Student").findOne({ schoolId: a._id });
    assert.equal(
      (
        await request(app)
          .post("/api/auth/student-login")
          .set("Origin", config.FRONTEND_ORIGIN)
          .send({
            schoolId: a.id,
            admissionNumber: pupil.admissionNumber,
            password,
          })
      ).status,
      200,
    );
    const restoredOwner = await User.findById(ownerA._id).select(
      "+sessionVersion",
    );
    const exported = await service.create(a.id, passphrase, restoredOwner);
    assert(
      exported.id,
      "Recovered school can export again without the original platform account or machine secrets",
    );
  },
  { timeout: 120000 },
);
