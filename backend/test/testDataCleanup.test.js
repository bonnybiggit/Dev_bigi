import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import mongoose from "mongoose";
import bcrypt from "bcrypt";
import {
  TestDataCleanup,
  cleanupTarget,
  assertCleanupDatabase,
  cleanupManifest,
} from "../src/services/testDataCleanup.js";
import { inspectArchive } from "../src/services/backupArchive.js";
import { runCleanupCLI } from "../src/scripts/cleanupTestData.js";
const { BSON } = mongoose.mongo,
  oid = () => new mongoose.Types.ObjectId();
const copy = (value) => BSON.deserialize(BSON.serialize({ value })).value;
const get = (row, key) =>
  key.split(".").reduce((value, part) => value?.[part], row);
const equal = (a, b) => String(a) === String(b);
const matches = (row, filter) =>
  Object.entries(filter).every(([key, value]) =>
    value &&
    typeof value === "object" &&
    !(value instanceof mongoose.Types.ObjectId)
      ? "$in" in value
        ? value.$in.some((item) => equal(item, get(row, key)))
        : false
      : equal(get(row, key), value),
  );
function memoryClient(config, initial) {
  const target = cleanupTarget(config);
  let state = copy(initial);
  const stats = { commands: 0, mutations: 0, deletes: 0, failDelete: null };
  const dump = () => BSON.serialize({ state });
  const db = {
    databaseName: target.database,
    listCollections() {
      return {
        async toArray() {
          return Object.keys(state)
            .sort()
            .map((name) => ({ name, type: "collection", options: {} }));
        },
      };
    },
    collection(name) {
      const table = {
        find(filter = {}, options = {}) {
          let projection = options.projection;
          const records = () =>
            Object.values(state[name] || [])
              .filter((row) => matches(row, filter))
              .map((row) =>
                options.raw
                  ? BSON.serialize(row)
                  : projection
                    ? Object.fromEntries(
                        Object.keys(projection).map((key) => [key, row[key]]),
                      )
                    : copy(row),
              );
          const cursor = {
            sort() {
              return cursor;
            },
            async toArray() {
              return records();
            },
            async *[Symbol.asyncIterator]() {
              for (const row of records()) yield row;
            },
          };
          return cursor;
        },
        async findOne(filter) {
          const row = (state[name] || []).find((row) => matches(row, filter));
          return row ? copy(row) : null;
        },
        listIndexes() {
          return {
            async toArray() {
              return [{ v: 2, key: { _id: 1 }, name: "_id_" }];
            },
          };
        },
        async insertOne(row) {
          stats.mutations++;
          (state[name] ||= []).push(copy(row));
          return { insertedId: row._id };
        },
        async deleteOne(filter) {
          stats.deletes++;
          if (stats.failDelete === name) return { deletedCount: 0 };
          const index = (state[name] || []).findIndex((row) =>
            matches(row, filter),
          );
          if (index < 0) return { deletedCount: 0 };
          stats.mutations++;
          state[name].splice(index, 1);
          return { deletedCount: 1 };
        },
      };
      return table;
    },
  };
  const client = {
    options: {
      dbName: target.database,
      replicaSet: target.replicaSet,
      hosts: [{ host: "127.0.0.1", port: target.port }],
    },
    db(name) {
      if (name === "admin")
        return {
          async command(command) {
            stats.commands++;
            return command.hello
              ? { isWritablePrimary: true, setName: target.replicaSet }
              : { config: { members: [{ host: `127.0.0.1:${target.port}` }] } };
          },
        };
      return db;
    },
    startSession() {
      let active = false;
      return {
        startTransaction() {
          active = true;
        },
        inTransaction() {
          return active;
        },
        async commitTransaction() {
          active = false;
        },
        async abortTransaction() {
          active = false;
        },
        async endSession() {},
        async withTransaction(work) {
          const saved = copy(state);
          try {
            return await work();
          } catch (error) {
            state = saved;
            throw error;
          }
        },
      };
    },
  };
  return { client, db, stats, dump, state: () => state };
}
async function fixture() {
  const owner = oid(),
    administrator = oid(),
    school = oid(),
    student = oid(),
    genuine = oid(),
    runId = randomUUID(),
    password = "Synthetic-owner-password-2026!",
    passphrase = "Synthetic-encrypted-backup-passphrase!";
  const config = {
    NODE_ENV: "test",
    uri: `mongodb://127.0.0.1:27099/dev_bigi_cleanup_test_${oid()}?replicaSet=cleanupTestRs`,
  };
  const data = {
    _testDataCleanupPolicy: [
      {
        _id: "local-test-only",
        environment: "test",
        maintenance: true,
        ownerId: owner,
        runIds: [runId],
      },
    ],
    users: [
      {
        _id: owner,
        name: "Retained owner",
        role: "super_admin",
        passwordHash: await bcrypt.hash(password, 4),
        isActive: true,
        mustChangePassword: false,
      },
      {
        _id: administrator,
        name: "Retained administrator",
        role: "school_admin",
        schoolId: school,
      },
    ],
    schools: [
      {
        _id: school,
        name: "Genuine school",
        createdBy: owner,
        backupOwnerId: administrator,
        schoolCode: "PERMANENT-RETAINED",
      },
    ],
    students: [
      {
        _id: student,
        schoolId: school,
        firstName: "Synthetic student",
        _testData: { synthetic: true, runId },
      },
      {
        _id: genuine,
        schoolId: school,
        firstName: "TEST-looking genuine student",
      },
    ],
    schoolclasses: [{ _id: oid(), schoolId: school, name: "Real class" }],
    _licenseIssuer: [{ _id: "school-code", payload: { amountMinor: 99999 } }],
  };
  const memory = memoryClient(config, data),
    folder = await fs.mkdtemp(
      path.join(os.tmpdir(), "bigischool-cleanup-unit-"),
    );
  const service = new TestDataCleanup(config, {
      client: memory.client,
      folder,
    }),
    spec = {
      version: 1,
      runId,
      schoolId: String(school),
      targets: [{ collection: "students", id: String(student) }],
    },
    credentials = { ownerId: String(owner), ownerPassword: password };
  return {
    owner,
    administrator,
    school,
    student,
    genuine,
    config,
    data,
    ...memory,
    folder,
    service,
    spec,
    credentials,
    passphrase,
  };
}
test("target guard refuses Atlas, remote and ordinary school/production databases before any database command", async () => {
  const suffix = "a".repeat(24),
    valid = `mongodb://127.0.0.1:27099/dev_bigi_cleanup_test_${suffix}?replicaSet=cleanupTestRs`;
  for (const uri of [
    "mongodb+srv://private:secret@cluster.mongodb.net/db",
    valid.replace("127.0.0.1", "localhost"),
    valid.replace("127.0.0.1", "example.com"),
    valid.replace("127.0.0.1", "127.0.0.1,example.com"),
    valid.replace("127.0.0.1", "private:secret@127.0.0.1"),
    valid.replace(`dev_bigi_cleanup_test_${suffix}`, "dev_bigi_school_local"),
    valid.replace(`dev_bigi_cleanup_test_${suffix}`, "production"),
    valid + "&tls=false",
    valid.replace(":27099", ":0"),
  ])
    assert.throws(
      () => cleanupTarget({ NODE_ENV: "test", uri }),
      /loopback test database/,
    );
  assert.throws(
    () => cleanupTarget({ NODE_ENV: "production", uri: valid }),
    /Production is refused/,
  );
  assert.throws(
    () => cleanupTarget({ uri: valid }),
    /explicit development or test/,
  );
  let calls = 0;
  await assert.rejects(
    assertCleanupDatabase(
      {
        options: {},
        db() {
          calls++;
          throw Error("must not query");
        },
      },
      { NODE_ENV: "test", uri: valid },
    ),
    /No database command/,
  );
  assert.equal(calls, 0);
});
test("default preview is read-only and identifies exact marked records without matching genuine test-looking names", async () => {
  const f = await fixture(),
    before = f.dump(),
    preview = await f.service.preview(f.spec, f.credentials);
  assert.equal(preview.total, 1);
  assert.deepEqual(preview.counts, { students: 1 });
  assert.equal(preview.blockers.length, 0);
  assert.equal(f.stats.mutations, 0);
  assert.deepEqual(f.dump(), before);
  assert.ok(preview.confirmation.includes(preview.database));
  assert.ok(preview.confirmation.includes(preview.digest));
  assert.equal(JSON.stringify(preview).includes("passwordHash"), false);
  assert.equal(preview.inventory.find((row) => row.name === "users").count, 2);
  assert.equal(
    preview.inventory.find((row) => row.name === "schoolclasses").count,
    1,
  );
});
test("unmarked, foreign-school, missing and unauthorized-run targets fail closed", async () => {
  for (const change of ["unmarked", "foreign", "missing", "run"]) {
    const f = await fixture();
    if (change === "unmarked") delete f.state().students[0]._testData;
    if (change === "foreign") f.state().students[0].schoolId = oid();
    if (change === "missing") f.spec.targets[0].id = String(oid());
    if (change === "run") f.spec.runId = randomUUID();
    await assert.rejects(f.service.preview(f.spec, f.credentials));
    assert.equal(f.stats.deletes, 0);
    assert.equal(f.stats.mutations, 0);
  }
});
test("owner accounts and configuration cannot become targets, even when explicitly marked synthetic", async () => {
  const f = await fixture();
  f.state().users[0].schoolId = f.school;
  f.state().users[0]._testData = { synthetic: true, runId: f.spec.runId };
  f.spec.targets = [{ collection: "users", id: String(f.owner) }];
  await assert.rejects(
    f.service.preview(f.spec, f.credentials),
    /always protected/,
  );
  for (const collection of [
    "schools",
    "schoolclasses",
    "academicsessions",
    "_licenseIssuer",
    "_testDataCleanupPolicy",
  ])
    assert.throws(() =>
      cleanupManifest.parse({
        ...f.spec,
        targets: [{ collection, id: String(f.school) }],
      }),
    );
  assert.throws(
    () =>
      cleanupManifest.parse({
        ...f.spec,
        targets: [f.spec.targets[0], f.spec.targets[0]],
      }),
    /Duplicate/,
  );
  assert.equal(f.stats.deletes, 0);
});
test("policy, owner authentication and active loopback replica identity are required", async () => {
  const f = await fixture();
  await assert.rejects(
    f.service.preview(f.spec, { ...f.credentials, ownerPassword: "wrong" }),
    /authentication failed/,
  );
  f.state()._testDataCleanupPolicy[0].environment = "production";
  await assert.rejects(
    f.service.preview(f.spec, f.credentials),
    /test-only maintenance policy/,
  );
  assert.equal(f.stats.deletes, 0);
  const g = await fixture();
  g.client.options.hosts.push({ host: "remote", port: 27017 });
  await assert.rejects(
    g.service.preview(g.spec, g.credentials),
    /No database command/,
  );
  assert.equal(g.stats.commands, 0);
});
test("references from retained records block backup approval, including nested string IDs across schools", async () => {
  const f = await fixture();
  f.state().retainedaudits = [
    { _id: oid(), schoolId: oid(), nested: { links: [String(f.student)] } },
  ];
  const plan = await f.service.preview(f.spec, f.credentials);
  assert.equal(plan.blockers[0].collection, "retainedaudits");
  await assert.rejects(
    f.service.backup(f.spec, {
      ...f.credentials,
      expectedDigest: plan.digest,
      passphrase: f.passphrase,
    }),
    /Retained records reference/,
  );
  assert.equal(f.stats.deletes, 0);
  assert.deepEqual(await fs.readdir(f.folder), []);
});
test("encrypted full backup retains owners and configuration and is verified before use", async () => {
  const f = await fixture(),
    plan = await f.service.preview(f.spec, f.credentials),
    before = f.dump();
  const backup = await f.service.backup(f.spec, {
    ...f.credentials,
    expectedDigest: plan.digest,
    passphrase: f.passphrase,
  });
  const bytes = await fs.readFile(backup.file);
  assert.equal(bytes.subarray(0, 10).toString(), "SCHOOLBK1\n");
  assert.equal(bytes.includes(Buffer.from("Synthetic student")), false);
  assert.equal(bytes.includes(Buffer.from("passwordHash")), false);
  const manifest = await inspectArchive(backup.file, f.passphrase);
  assert.equal(manifest.scope, "test-data-cleanup-v1");
  assert.equal(
    manifest.collections.find((row) => row.name === "users").count,
    2,
  );
  assert.equal(
    manifest.collections.find((row) => row.name === "schoolclasses").count,
    1,
  );
  await assert.rejects(
    f.service.verifyBackup(
      backup.file,
      "Wrong-encrypted-backup-passphrase!",
      plan,
    ),
  );
  assert.equal(f.stats.deletes, 0);
  assert.deepEqual(f.dump(), before);
});
test("execution requires exact confirmation, stopped writers and an original verified encrypted backup", async () => {
  const f = await fixture(),
    plan = await f.service.preview(f.spec, f.credentials),
    options = {
      ...f.credentials,
      expectedDigest: plan.digest,
      passphrase: f.passphrase,
      backupFile: path.join(f.folder, randomUUID() + ".schoolbackup"),
      applicationStopped: true,
    };
  await assert.rejects(
    f.service.execute(f.spec, { ...options, applicationStopped: false }),
    /Stop every application/,
  );
  await assert.rejects(
    f.service.execute(f.spec, { ...options, confirmation: "yes" }),
    /exact database/,
  );
  await assert.rejects(
    f.service.execute(f.spec, { ...options, confirmation: plan.confirmation }),
  );
  assert.equal(f.stats.deletes, 0);
});
test("stale snapshots, changed retained records, or corrupt backups prevent all simulated deletes", async () => {
  const f = await fixture(),
    plan = await f.service.preview(f.spec, f.credentials),
    backup = await f.service.backup(f.spec, {
      ...f.credentials,
      expectedDigest: plan.digest,
      passphrase: f.passphrase,
    });
  const options = {
    ...f.credentials,
    expectedDigest: plan.digest,
    passphrase: f.passphrase,
    backupFile: backup.file,
    applicationStopped: true,
    confirmation: plan.confirmation,
  };
  f.state().students[1].firstName = "Genuine record changed";
  await assert.rejects(
    f.service.execute(f.spec, options),
    /Snapshot or manifest changed/,
  );
  f.state().students[1].firstName = "TEST-looking genuine student";
  const file = await fs.readFile(backup.file);
  file[file.length - 1] ^= 1;
  await fs.writeFile(backup.file, file);
  await assert.rejects(
    f.service.execute(f.spec, options),
    /integrity verification failed/,
  );
  assert.equal(f.stats.deletes, 0);
});
test("confirmed execution is tested ONLY against memory mocks; genuine records and owner/configuration bytes remain unchanged", async () => {
  const f = await fixture(),
    plan = await f.service.preview(f.spec, f.credentials),
    backup = await f.service.backup(f.spec, {
      ...f.credentials,
      expectedDigest: plan.digest,
      passphrase: f.passphrase,
    });
  const preserved = Object.fromEntries(
    Object.entries(f.state())
      .filter(([name]) => name !== "students")
      .map(([name, rows]) => [name, BSON.serialize({ rows })]),
  );
  const genuine = BSON.serialize(f.state().students[1]);
  const result = await f.service.execute(f.spec, {
    ...f.credentials,
    expectedDigest: plan.digest,
    passphrase: f.passphrase,
    backupFile: backup.file,
    applicationStopped: true,
    confirmation: plan.confirmation,
  });
  assert.equal(result.deleted, 1);
  assert.equal(f.stats.deletes, 1);
  assert.equal(f.state().students.length, 1);
  assert.deepEqual(BSON.serialize(f.state().students[0]), genuine);
  for (const [name, bytes] of Object.entries(preserved))
    assert.deepEqual(BSON.serialize({ rows: f.state()[name] }), bytes);
  assert.equal(f.state()._testDataCleanupAudit.length, 1);
  assert.equal(f.state()._testDataCleanupAudit[0].backupSha256, backup.sha256);
});
test("a failed conditional delete aborts the simulated transaction", async () => {
  const f = await fixture(),
    guardian = oid();
  f.state().guardians = [
    {
      _id: guardian,
      schoolId: f.school,
      _testData: { synthetic: true, runId: f.spec.runId },
    },
  ];
  f.spec.targets.push({ collection: "guardians", id: String(guardian) });
  const plan = await f.service.preview(f.spec, f.credentials),
    backup = await f.service.backup(f.spec, {
      ...f.credentials,
      expectedDigest: plan.digest,
      passphrase: f.passphrase,
    }),
    before = f.dump();
  f.stats.failDelete = "students";
  await assert.rejects(
    f.service.execute(f.spec, {
      ...f.credentials,
      expectedDigest: plan.digest,
      passphrase: f.passphrase,
      backupFile: backup.file,
      applicationStopped: true,
      confirmation: plan.confirmation,
    }),
    /transaction was aborted/,
  );
  assert.deepEqual(f.dump(), before);
});
test("CLI never falls back to application MONGODB_URI and rejects production before connecting", async (t) => {
  let connects = 0;
  t.mock.method(mongoose.mongo.MongoClient.prototype, "connect", async () => {
    connects++;
    throw Error("must not connect");
  });
  await assert.rejects(
    runCleanupCLI([], {
      NODE_ENV: "test",
      MONGODB_URI: "mongodb+srv://private:secret@cluster.mongodb.net/app",
    }),
    /dedicated loopback/,
  );
  await assert.rejects(
    runCleanupCLI([], {
      NODE_ENV: "production",
      TEST_DATA_CLEANUP_URI: `mongodb://127.0.0.1:27099/dev_bigi_cleanup_test_${oid()}?replicaSet=cleanupTestRs`,
    }),
    /Production is refused/,
  );
  assert.equal(connects, 0);
});
