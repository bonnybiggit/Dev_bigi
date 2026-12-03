import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import mongoose from "mongoose";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import request from "supertest";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { CloudBackupService } from "../src/services/cloudBackups.js";
import { TenantBackupService } from "../src/services/tenantBackups.js";
import { School } from "../src/models/School.js";
import { User } from "../src/models/User.js";
import { initializeDatabase } from "../src/initializeDatabase.js";
import { createApp } from "../src/app.js";
import {
  readCloudBackupConfig,
  signBackupRequest,
  verifyBackupRequest,
  newRecoveryKey,
  recoveryProof,
  hash,
  CHUNK_BYTES,
} from "../src/services/cloudBackupProtocol.js";
import { transform } from "esbuild";
import { readConfig } from "../src/config.js";

let mongo,
  db,
  vault,
  peer,
  key,
  clock,
  folder,
  tenant,
  source,
  actor,
  platform,
  app,
  config;
const mails = [],
  password = "Cloud-owner-password-2026!";
const rpc = (operation, payload = {}) =>
  vault.rpc(signBackupRequest(peer, operation, payload, clock));
const identity = () => ({
  schoolCode: peer.schoolCode,
  ...recoveryProof(peer.schoolCode, key),
});
const cookie = (user) =>
  `dev_bigi_session=${jwt.sign({ version: user.sessionVersion || 0 }, config.JWT_SECRET, { subject: String(user._id), issuer: "dev-bigi", audience: "dev-bigi-web", expiresIn: "1h" })}`;
const post = (url, payload, user = actor, origin = config.FRONTEND_ORIGIN) =>
  request(app)
    .post("/api/cloud-backups" + url)
    .set("Origin", origin)
    .set("Cookie", cookie(user))
    .send({ currentPassword: password, payload });
before(
  async () => {
    mongo = await MongoMemoryReplSet.create({
      replSet: { count: 1 },
      instanceOpts: [{ launchTimeout: 60000 }],
    });
    await mongoose.connect(mongo.getUri("cloud_backup_source_test"));
    await initializeDatabase();
    db = mongoose.connection.getClient().db("cloud_backup_vault_test");
    clock = new Date();
    folder = await fs.mkdtemp(path.join(os.tmpdir(), "cloud-backup-focused-"));
    platform = await User.create({
      name: "Temporary Owner",
      email: "platform@backup.test",
      role: "super_admin",
      passwordHash: await bcrypt.hash(password, 4),
    });
    const school = await School.create({
      name: "Cloud Backup School",
      city: "Lagos",
      country: "Nigeria",
      schoolType: "Primary",
      createdBy: platform._id,
    });
    actor = await User.create({
      name: "Backup Owner",
      email: "owner@backup.test",
      role: "school_admin",
      schoolId: school._id,
      passwordHash: await bcrypt.hash(password, 4),
    });
    await School.updateOne(
      { _id: school._id },
      { $set: { backupOwnerId: actor._id } },
    );
    peer = {
      schoolId: String(school._id),
      schoolCode: school.schoolCode,
      sourceId: randomUUID(),
      key: randomBytes(32).toString("base64"),
    };
    config = {
      NODE_ENV: "test",
      JWT_SECRET: "cloud-backup-test-secret-at-least-32-characters",
      FRONTEND_ORIGIN: "http://localhost:5173",
      CLOUD_BACKUP_MODE: "source",
      CLOUD_BACKUP_URL: "https://vault.example.test",
      CLOUD_BACKUP_PEERS: [peer],
      DESKTOP_MODE: true,
    };
    vault = new CloudBackupService(
      { CLOUD_BACKUP_MODE: "vault", CLOUD_BACKUP_PEERS: [peer] },
      {
        db,
        now: () => clock,
        mail: async (_config, message) => mails.push(message),
      },
    );
    tenant = new TenantBackupService(config, { folder });
    const transport = async (_url, packet) =>
      packet.kind === "machine"
        ? vault.rpc(packet)
        : packet.operation === "chunk"
          ? vault.recoveryChunk(packet.payload)
          : vault.recover(packet.operation, packet.payload);
    source = new CloudBackupService(config, {
      tenantBackups: tenant,
      transport,
      now: () => clock,
    });
    app = createApp(config, { tenantBackups: tenant, cloudBackups: source });
    key = newRecoveryKey();
  },
  { timeout: 120000 },
);
after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
  if (folder) await fs.rm(folder, { recursive: true, force: true });
});

test("disabled configuration ignores incomplete secrets; signing rejects tampering, wrong school and expiry", () => {
  assert.deepEqual(readCloudBackupConfig({ CLOUD_BACKUP_MAIL_URL: "broken" }), {
    CLOUD_BACKUP_MODE: "off",
  });
  assert.throws(() =>
    readCloudBackupConfig({
      CLOUD_BACKUP_MODE: "source",
      CLOUD_BACKUP_URL: "http://localhost",
    }),
  );
  const environment = {
    MONGODB_URI:
      "mongodb://127.0.0.1:27099/dev_bigi_school_local?replicaSet=tests",
    JWT_SECRET: config.JWT_SECRET,
    FRONTEND_ORIGIN: "https://vault.example.test",
    CLOUD_BACKUP_MODE: "vault",
    CLOUD_BACKUP_PEERS: JSON.stringify([peer]),
    CLOUD_BACKUP_MAIL_URL: "https://mailer.example.test/send",
    CLOUD_BACKUP_MAIL_TOKEN: "x".repeat(32),
  };
  assert.equal(readConfig(environment).CLOUD_BACKUP_MODE, "vault");
  assert.throws(
    () => readConfig({ ...environment, BACKUPS_ENABLED: "true" }),
    /local backups disabled/,
  );
  assert.throws(
    () =>
      readConfig({
        ...environment,
        CLOUD_SYNC_MODE: "receiver",
        CLOUD_SYNC_PEERS: JSON.stringify([peer]),
      }),
    /separate instance/,
  );
  const p = signBackupRequest(peer, "status", {}, clock);
  assert.equal(
    verifyBackupRequest(vault.config, p, clock).schoolCode,
    peer.schoolCode,
  );
  assert.throws(() =>
    verifyBackupRequest(
      vault.config,
      { ...p, payload: { changed: true } },
      clock,
    ),
  );
  assert.throws(() =>
    verifyBackupRequest(
      vault.config,
      { ...p, schoolId: "a".repeat(24) },
      clock,
    ),
  );
  assert.throws(() =>
    verifyBackupRequest(vault.config, p, new Date(+clock + 121000)),
  );
});
test("vault rejects unsigned requests, replay and all ordinary application endpoints", async () => {
  const remote = createApp(
    { ...config, CLOUD_BACKUP_MODE: "vault" },
    { cloudBackups: vault },
  );
  assert.equal(
    (await request(remote).post("/api/cloud-backups/rpc").send({})).status,
    400,
  );
  assert.equal((await request(remote).get("/api/schools")).status, 403);
  const packet = signBackupRequest(peer, "status", {}, clock);
  assert.equal(
    (await request(remote).post("/api/cloud-backups/rpc").send(packet)).status,
    200,
  );
  await assert.rejects(vault.rpc(packet), /already processed/);
});
test("owner and Origin controls apply before email or archive operations", async () => {
  assert.equal(
    (await post("/owner/status", {}, actor, "https://foreign.test")).status,
    403,
  );
  assert.equal((await post("/owner/status", {}, platform)).status, 403);
  const other = await User.create({
    name: "Other",
    email: "other@backup.test",
    schoolId: actor.schoolId,
    role: "school_admin",
    passwordHash: await bcrypt.hash(password, 4),
  });
  assert.equal((await post("/owner/status", {}, other)).status, 403);
  assert.equal(
    (
      await post(
        "/replacement/request",
        { schoolCode: peer.schoolCode, recoveryKey: key },
        platform,
      )
    ).status,
    403,
  );
});
test("email enrollment requires one-time code and stores only a recovery proof", async () => {
  await assert.rejects(
    rpc("key.add", recoveryProof(peer.schoolCode, key)),
    /Verify a recovery email/,
  );
  const challenge = await rpc("email.request", { email: "Owner@backup.test" });
  await assert.rejects(
    rpc("email.confirm", { ...challenge, code: "000000" }),
    /invalid or expired/,
  );
  await rpc("email.confirm", { ...challenge, code: mails.at(-1).code });
  await assert.rejects(
    rpc("email.confirm", { ...challenge, code: mails.at(-1).code }),
    /invalid or expired/,
  );
  await rpc("key.add", recoveryProof(peer.schoolCode, key));
  const settings = await db
    .collection("_cloudBackupSettings")
    .findOne({ _id: peer.schoolCode });
  assert.equal(settings.email, "owner@backup.test");
  assert.ok(!JSON.stringify(settings).includes(key));
  assert.equal(
    (await rpc("key.check", recoveryProof(peer.schoolCode, key))).valid,
    true,
  );
});
let archive;
test("real school archive round trips through encrypted chunk upload; vault retains no plaintext school records", async () => {
  archive = await source.upload(actor, key);
  assert.equal(archive.complete, true);
  const list = await rpc("status");
  assert.equal(list.backups.length, 1);
  const stored = await db
    .collection("_cloudBackupArchives")
    .findOne({ _id: archive.id });
  const data = await vault.archiveData(stored);
  assert.equal(hash(data), stored.sha256);
  assert.ok(!data.includes(Buffer.from("Cloud Backup School")));
  assert.equal(await db.collection("schools").countDocuments(), 0);
  const count = await tenant.jobs.countDocuments();
  assert.equal((await source.upload(actor, key, archive.id)).id, archive.id);
  assert.equal(await tenant.jobs.countDocuments(), count);
  const restarted = new CloudBackupService(vault.config, {
    db,
    now: () => clock,
  });
  assert.equal((await restarted.list(peer.schoolCode)).length, 1);
});
test("incomplete chunks never appear as recoverable; conflicting retries and oversize metadata fail", async () => {
  const data = randomBytes(CHUNK_BYTES + 9),
    id = randomUUID();
  await rpc("upload.begin", {
    id,
    keyId: identity().keyId,
    bytes: data.length,
    sha256: hash(data),
  });
  await assert.rejects(rpc("upload.finish", { id }), /incomplete/);
  assert.equal((await vault.list(peer.schoolCode)).length, 1);
  const remote = createApp(
    { ...config, CLOUD_BACKUP_MODE: "vault" },
    { cloudBackups: vault },
  );
  const accepted = await request(remote)
    .post("/api/cloud-backups/rpc")
    .send(
      signBackupRequest(
        peer,
        "upload.chunk",
        {
          id,
          index: 0,
          data: data.subarray(0, CHUNK_BYTES).toString("base64"),
        },
        clock,
      ),
    );
  assert.equal(accepted.status, 200);
  await rpc("upload.chunk", {
    id,
    index: 0,
    data: data.subarray(0, CHUNK_BYTES).toString("base64"),
  });
  await assert.rejects(
    rpc("upload.chunk", {
      id,
      index: 0,
      data: randomBytes(CHUNK_BYTES).toString("base64"),
    }),
    /conflicts/,
  );
  await rpc("upload.chunk", {
    id,
    index: 1,
    data: data.subarray(CHUNK_BYTES).toString("base64"),
  });
  assert.equal((await rpc("upload.finish", { id })).complete, true);
  await assert.rejects(
    rpc("upload.begin", {
      id: randomUUID(),
      keyId: identity().keyId,
      bytes: 64 * 1024 * 1024 + 1,
      sha256: hash(data),
    }),
  );
});
test("email recovery requires correct key and code; imports verified archive without changing live school records", async () => {
  await assert.rejects(
    vault.recover("request", { ...identity(), proof: "0".repeat(64) }),
    /authorization failed/,
  );
  const challenge = await vault.recover("request", identity());
  await assert.rejects(
    vault.recover("confirm", { ...identity(), ...challenge, code: "000000" }),
    /invalid or expired/,
  );
  const grant = await vault.recover("confirm", {
    ...identity(),
    ...challenge,
    code: mails.at(-1).code,
  });
  const imported = await source.importRecovery(platform, {
    token: grant.token,
    id: archive.id,
    schoolCode: peer.schoolCode,
    recoveryKey: key,
  });
  const manifest = await tenant.inspect(tenant.file(imported.id), key);
  assert.equal(manifest.schoolCode, peer.schoolCode);
  assert.equal(await School.countDocuments(), 1);
  await assert.rejects(
    vault.recoveryChunk({ token: grant.token, id: randomUUID(), index: 0 }),
    /authorization failed/,
  );
  clock = new Date(+clock + 601000);
  await assert.rejects(
    vault.recoveryChunk({ token: grant.token, id: archive.id, index: 0 }),
    /authorization failed/,
  );
});
test("expired codes, mail failure and attempt limits fail closed", async () => {
  const challenge = await vault.recover("request", identity());
  clock = new Date(+clock + 601000);
  await assert.rejects(
    vault.recover("confirm", {
      ...identity(),
      ...challenge,
      code: mails.at(-1).code,
    }),
    /invalid or expired/,
  );
  const failing = new CloudBackupService(vault.config, {
    db,
    now: () => clock,
    mail: async () => {
      throw new Error("provider secret");
    },
  });
  await assert.rejects(
    failing.recover("request", identity()),
    /could not be delivered/,
  );
  const next = await vault.recover("request", identity());
  for (let n = 0; n < 5; n++)
    await assert.rejects(
      vault.recover("confirm", { ...identity(), ...next, code: "000000" }),
    );
  await assert.rejects(
    vault.recover("confirm", {
      ...identity(),
      ...next,
      code: mails.at(-1).code,
    }),
    /Too many/,
  );
});
test("revocation invalidates existing grants and old keys; changing email invalidates pending recovery", async () => {
  clock = new Date(+clock + 601000);
  const challenge = await vault.recover("request", identity());
  const grant = await vault.recover("confirm", {
    ...identity(),
    ...challenge,
    code: mails.at(-1).code,
  });
  await rpc("key.revoke");
  await assert.rejects(
    vault.recoveryChunk({ token: grant.token, id: archive.id, index: 0 }),
    /authorization failed/,
  );
  await assert.rejects(
    vault.recover("request", identity()),
    /authorization failed/,
  );
  await rpc("key.add", recoveryProof(peer.schoolCode, key));
  const pending = await vault.recover("request", identity()),
    pendingCode = mails.at(-1).code;
  const enrollment = await rpc("email.request", { email: "new@backup.test" });
  await rpc("email.confirm", { ...enrollment, code: mails.at(-1).code });
  await assert.rejects(
    vault.recover("confirm", { ...identity(), ...pending, code: pendingCode }),
    /verification has changed/,
  );
});
test("cloud backup UI and desktop integration parse without production build", async () => {
  await transform(
    await fs.readFile("frontend/src/components/CloudBackups.jsx", "utf8"),
    { loader: "jsx" },
  );
  await transform(
    await fs.readFile("frontend/src/pages/SchoolBackups.jsx", "utf8"),
    { loader: "jsx" },
  );
  const runtime = await fs.readFile("desktop/runtime.cjs", "utf8");
  assert.match(runtime, /readCloudBackupConfig/);
});

test("invalid recovery proofs cannot consume a school's verification quota", async () => {
  clock = new Date(+clock + 601000);
  for (let n = 0; n < 6; n++)
    await assert.rejects(
      vault.recover("request", { ...identity(), proof: "0".repeat(64) }),
      /authorization failed/,
    );
  const challenge = await vault.recover("request", identity());
  assert.ok(challenge.challengeId);
});

test("chunk integrity verification uses one bounded cursor and refuses foreign-school archives and chunks", async () => {
  const id = randomUUID(),
    data = randomBytes(CHUNK_BYTES * 12 + 31);
  const row = {
    _id: id,
    schoolCode: peer.schoolCode,
    bytes: data.length,
    sha256: hash(data),
  };
  const chunks = Array.from(
    { length: Math.ceil(data.length / CHUNK_BYTES) },
    (_, index) => ({
      _id: `${id}:${index}`,
      schoolCode: peer.schoolCode,
      data: data
        .subarray(index * CHUNK_BYTES, (index + 1) * CHUNK_BYTES)
        .toString("base64"),
    }),
  );
  await db.collection("_cloudBackupChunks").insertMany([...chunks].reverse());
  let finds = 0,
    singleFinds = 0;
  const measured = new CloudBackupService(vault.config, {
    db: {
      collection(name) {
        const collection = db.collection(name);
        return name === "_cloudBackupChunks"
          ? {
              find(...args) {
                finds++;
                return collection.find(...args);
              },
              findOne(...args) {
                singleFinds++;
                return collection.findOne(...args);
              },
            }
          : collection;
      },
    },
  });
  assert.deepEqual(await measured.archiveData(row), data);
  assert.equal(finds, 1);
  assert.equal(singleFinds, 0);
  const foreignSchool = `SCH-${randomUUID().toUpperCase()}`,
    foreignId = randomUUID();
  await db
    .collection("_cloudBackupChunks")
    .updateOne({ _id: `${id}:10` }, { $set: { schoolCode: foreignSchool } });
  await assert.rejects(measured.archiveData(row), /incomplete/);
  await db
    .collection("_cloudBackupArchives")
    .insertOne({
      _id: foreignId,
      id: foreignId,
      schoolCode: foreignSchool,
      keyId: randomUUID(),
      bytes: 3,
      sha256: hash("abc"),
      status: "complete",
      createdAt: clock,
    });
  clock = new Date(+clock + 601000);
  const challenge = await vault.recover("request", identity());
  const grant = await vault.recover("confirm", {
    ...identity(),
    ...challenge,
    code: mails.at(-1).code,
  });
  await assert.rejects(
    vault.recoveryChunk({ token: grant.token, id: foreignId, index: 0 }),
    /authorization failed/,
  );
  await assert.rejects(
    rpc("upload.begin", {
      id: foreignId,
      keyId: identity().keyId,
      bytes: 3,
      sha256: hash("abc"),
    }),
    /identity conflict/,
  );
  assert.equal(
    (await db.collection("_cloudBackupArchives").findOne({ _id: foreignId }))
      .schoolCode,
    foreignSchool,
  );
});

test("empty replacement HTTP flow imports a cloud archive; authentication, expiry and grant changes stay enforced", async () => {
  clock = new Date(+clock + 601000);
  const client = await new mongoose.mongo.MongoClient(
    mongo.getUri("cloud_backup_replacement_test"),
  ).connect();
  try {
    await client.db().collection("users").insertOne(platform.toObject());
    const replacementTenant = new TenantBackupService(config, {
      client,
      folder: path.join(folder, "replacement"),
    });
    const replacementSource = new CloudBackupService(config, {
      tenantBackups: replacementTenant,
      transport: source.transport,
      now: () => clock,
    });
    const replacementApp = createApp(config, {
      tenantBackups: replacementTenant,
      cloudBackups: replacementSource,
    });
    const call = (operation, payload, currentPassword = password) =>
      request(replacementApp)
        .post("/api/cloud-backups/replacement/" + operation)
        .set("Origin", config.FRONTEND_ORIGIN)
        .set("Cookie", cookie(platform))
        .send({ currentPassword, payload });
    const payload = { schoolCode: peer.schoolCode, recoveryKey: key };
    assert.equal((await call("request", payload, "incorrect")).status, 403);
    const requested = await call("request", payload);
    assert.equal(requested.status, 200);
    const verified = await call("confirm", {
      ...payload,
      challengeId: requested.body.challengeId,
      code: mails.at(-1).code,
    });
    assert.equal(verified.status, 200);
    const imported = await call("import", {
      ...payload,
      token: verified.body.token,
      id: archive.id,
    });
    assert.equal(imported.status, 200);
    assert.equal(imported.body.backup.status, "uploaded");
    assert.equal(await client.db().collection("schools").countDocuments(), 0);
    const stage = await replacementTenant.stage(
      imported.body.backup.id,
      null,
      platform,
      {
        passphrase: key,
        schoolCode: peer.schoolCode,
        archiveOwnerPassword: password,
      },
      true,
    );
    assert.equal(stage.schoolCode, peer.schoolCode);
    assert.equal(await client.db().collection("schools").countDocuments(), 0);
    const enrollment = await rpc("email.request", {
      email: "changed-again@backup.test",
    });
    await rpc("email.confirm", { ...enrollment, code: mails.at(-1).code });
    await assert.rejects(
      vault.recoveryChunk({
        token: verified.body.token,
        id: archive.id,
        index: 0,
      }),
      /authorization failed/,
    );
  } finally {
    await client.close();
  }
});
