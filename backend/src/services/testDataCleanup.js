import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";
import bcrypt from "bcrypt";
import { z } from "zod";
import {
  exportArchive,
  inspectArchive,
  fileHash,
  passwordCheck,
} from "./backupArchive.js";
import { fail } from "./schoolConfiguration.js";

const { BSON } = mongoose.mongo;
const hash = (value) => createHash("sha256").update(value).digest("hex");
const oid = z.string().regex(/^[a-f0-9]{24}$/);
// Deliberate allowlist: school identity, academic configuration, counters, licensing,
// owner ledgers and other system collections can never be deletion targets.
export const cleanupCollections = Object.freeze([
  "users",
  "students",
  "staff",
  "guardians",
  "studentguardians",
  "attendances",
  "attendanceaudits",
  "invoices",
  "payments",
  "invoiceentries",
  "financeaudits",
  "examinations",
  "results",
  "resultrevisions",
  "examinationaudits",
  "resultcomments",
  "reportcards",
  "admissionapplications",
  "studentmedicals",
  "admissionaudits",
  "issueddocuments",
  "homeworkassignments",
  "homeworksubmissions",
  "homeworkattachments",
  "homeworkaudits",
  "announcements",
  "announcementreads",
  "announcementaudits",
]);
export const cleanupManifest = z
  .object({
    version: z.literal(1),
    runId: z.uuid(),
    schoolId: oid,
    targets: z
      .array(
        z.object({ collection: z.enum(cleanupCollections), id: oid }).strict(),
      )
      .min(1)
      .max(10000),
  })
  .strict()
  .superRefine((value, context) => {
    const keys = value.targets.map((row) => row.collection + ":" + row.id);
    if (new Set(keys).size !== keys.length)
      context.addIssue({
        code: "custom",
        message: "Duplicate cleanup targets are refused.",
      });
  });
export function cleanupTarget(config) {
  if (!["development", "test"].includes(config.NODE_ENV))
    fail(
      403,
      "Cleanup requires an explicit development or test environment. Production is refused.",
    );
  const match =
    typeof config.uri === "string" &&
    config.uri.match(
      /^mongodb:\/\/127\.0\.0\.1:(\d+)\/(dev_bigi_cleanup_test_[a-f0-9]{24})\?replicaSet=([A-Za-z0-9_-]+)$/,
    );
  if (!match || +match[1] < 1 || +match[1] > 65535)
    fail(
      403,
      "Cleanup accepts only a dedicated loopback test database. Atlas, production, ordinary school databases and remote hosts are refused.",
    );
  return { port: +match[1], database: match[2], replicaSet: match[3] };
}
export async function assertCleanupDatabase(client, config) {
  const target = cleanupTarget(config),
    options = client.options;
  if (
    !options ||
    options.srvHost ||
    options.dbName !== target.database ||
    options.replicaSet !== target.replicaSet ||
    options.hosts?.length !== 1 ||
    options.hosts[0].host !== "127.0.0.1" ||
    options.hosts[0].port !== target.port
  )
    fail(
      403,
      "Actual client does not match the dedicated local test target. No database command was sent.",
    );
  const hello = await client.db("admin").command({ hello: 1 });
  const { config: replica } = await client
    .db("admin")
    .command({ replSetGetConfig: 1 });
  if (
    !hello.isWritablePrimary ||
    hello.setName !== target.replicaSet ||
    replica?.members?.length !== 1 ||
    replica.members[0].host !== `127.0.0.1:${target.port}`
  )
    fail(
      403,
      "Cleanup requires the declared single-member loopback test replica set.",
    );
  return target;
}
const key = (name, id) => `${name}:${id}`;
const schemaHash = (descriptor) =>
  hash(
    BSON.serialize({
      options: descriptor.options || {},
      indexes: descriptor.indexes,
    }),
  );
const snapshotHash = (inventory) => hash(JSON.stringify(inventory));
function references(value, ids) {
  if (value == null || Buffer.isBuffer(value) || value instanceof Date)
    return false;
  if (value instanceof mongoose.Types.ObjectId) return ids.has(String(value));
  if (typeof value === "string")
    return /^[a-f0-9]{24}$/i.test(value) && ids.has(value.toLowerCase());
  if (Array.isArray(value)) return value.some((item) => references(item, ids));
  if (typeof value === "object")
    return Object.values(value).some((item) => references(item, ids));
  return false;
}
export const cleanupBackupDirectory = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../.local/test-data-cleanup-backups",
);
export class TestDataCleanup {
  constructor(config, { client, folder = cleanupBackupDirectory } = {}) {
    this.config = config;
    this.target = cleanupTarget(config);
    this.client = client;
    this.folder = path.resolve(folder);
  }
  async ready(ownerId, ownerPassword, session) {
    await assertCleanupDatabase(this.client, this.config);
    this.db = this.client.db(this.target.database);
    const policy = await this.db
      .collection("_testDataCleanupPolicy")
      .findOne({ _id: "local-test-only" }, { session });
    if (
      !policy ||
      policy.environment !== "test" ||
      policy.maintenance !== true ||
      !Array.isArray(policy.runIds) ||
      String(policy.ownerId) !== oid.parse(ownerId)
    )
      fail(
        403,
        "A test-only maintenance policy and its configured owner are required.",
      );
    const owner = await this.db
      .collection("users")
      .findOne(
        {
          _id: new mongoose.Types.ObjectId(ownerId),
          role: "super_admin",
          isActive: true,
          mustChangePassword: false,
        },
        { session },
      );
    if (
      !owner ||
      typeof ownerPassword !== "string" ||
      !(await bcrypt.compare(ownerPassword, owner.passwordHash))
    )
      fail(403, "Active platform-owner authentication failed.");
    return policy;
  }
  async scan(input, policy, session) {
    const spec = cleanupManifest.parse(input);
    spec.targets.sort((a, b) =>
      key(a.collection, a.id).localeCompare(key(b.collection, b.id)),
    );
    if (!policy.runIds.includes(spec.runId))
      fail(
        403,
        "This synthetic run is not explicitly authorized by the test policy.",
      );
    const names = (
      await this.db.listCollections({}, { nameOnly: false }).toArray()
    )
      .filter((row) => !row.name.startsWith("system."))
      .sort((a, b) => a.name.localeCompare(b.name));
    if (
      names.some(
        (row) =>
          row.type !== "collection" ||
          row.options?.capped ||
          row.options?.timeseries,
      )
    )
      fail(409, "Unsupported database namespace; cleanup was refused.");
    const selected = new Set(
        spec.targets.map((row) => key(row.collection, row.id)),
      ),
      ids = new Set(spec.targets.map((row) => row.id));
    const inventory = [],
      retained = [],
      found = new Set(),
      blockers = [];
    for (const descriptor of names) {
      const collection = this.db.collection(descriptor.name),
        digest = createHash("sha256"),
        keep = createHash("sha256");
      let count = 0,
        keepCount = 0;
      const indexes = await collection.listIndexes().toArray();
      for await (const raw of collection
        .find({}, { session, raw: true })
        .sort({ _id: 1 })) {
        if (!Buffer.isBuffer(raw))
          fail(409, "Lossless BSON snapshot is required.");
        const row = BSON.deserialize(raw),
          identity = key(descriptor.name, String(row._id));
        digest.update(raw);
        count++;
        if (selected.has(identity)) {
          found.add(identity);
          const marker = row._testData;
          if (
            String(row.schoolId) !== spec.schoolId ||
            marker?.synthetic !== true ||
            marker.runId !== spec.runId
          )
            fail(
              409,
              "A target lacks exact school identity and synthetic-run provenance.",
            );
          if (
            descriptor.name === "users" &&
            !["teacher", "student", "parent"].includes(row.role)
          )
            fail(403, "Owner and administrator accounts are always protected.");
        } else {
          const { _id, ...fields } = row;
          if (references(fields, ids))
            blockers.push({ collection: descriptor.name, id: String(_id) });
          keep.update(raw);
          keepCount++;
        }
      }
      const schema = schemaHash({ ...descriptor, indexes });
      inventory.push({
        name: descriptor.name,
        count,
        sha256: digest.digest("hex"),
        schema,
      });
      retained.push({
        name: descriptor.name,
        count: keepCount,
        sha256: keep.digest("hex"),
        schema,
      });
    }
    if (found.size !== selected.size)
      fail(
        409,
        "One or more explicitly listed test records are missing. Nothing was selected by a name or email pattern.",
      );
    const snapshot = snapshotHash(inventory),
      digest = hash(
        JSON.stringify({ database: this.target.database, spec, snapshot }),
      );
    const confirmation = `CLEAN TEST DATA ${this.target.database} ${spec.runId} ${digest}`;
    return {
      version: 1,
      database: this.target.database,
      spec,
      digest,
      snapshot,
      inventory,
      retained,
      blockers,
      counts: Object.fromEntries(
        [...new Set(spec.targets.map((row) => row.collection))].map((name) => [
          name,
          spec.targets.filter((row) => row.collection === name).length,
        ]),
      ),
      total: spec.targets.length,
      confirmation,
    };
  }
  async preview(input, { ownerId, ownerPassword }) {
    const session = this.client.startSession();
    try {
      return await session.withTransaction(
        async () => {
          const policy = await this.ready(ownerId, ownerPassword, session);
          return this.scan(input, policy, session);
        },
        { readConcern: { level: "snapshot" } },
      );
    } finally {
      await session.endSession();
    }
  }
  assertPlan(plan, expectedDigest) {
    if (
      !/^[a-f0-9]{64}$/.test(expectedDigest || "") ||
      plan.digest !== expectedDigest
    )
      fail(409, "Snapshot or manifest changed. Run a new dry-run preview.");
    if (plan.blockers.length)
      fail(
        409,
        "Retained records reference cleanup targets. No cleanup or backup approval was granted.",
      );
  }
  async backup(input, { ownerId, ownerPassword, expectedDigest, passphrase }) {
    passwordCheck(passphrase);
    const plan = await this.preview(input, { ownerId, ownerPassword });
    this.assertPlan(plan, expectedDigest);
    await fs.mkdir(this.folder, { recursive: true, mode: 0o700 });
    if (
      path.resolve(await fs.realpath(this.folder)).toLowerCase() !==
      this.folder.toLowerCase()
    )
      fail(403, "Redirected cleanup backup storage is refused.");
    const file = path.join(this.folder, `${randomUUID()}.schoolbackup`);
    const metadata = {
      scope: "test-data-cleanup-v1",
      database: plan.database,
      runId: plan.spec.runId,
      schoolId: plan.spec.schoolId,
      planDigest: plan.digest,
      snapshot: plan.snapshot,
    };
    const policy = await this.ready(ownerId, ownerPassword);
    const result = await exportArchive(
      this.db,
      this.client,
      file,
      passphrase,
      metadata,
      {
        names: plan.inventory.map((row) => row.name),
        filter: () => ({}),
        transform: (_name, raw) => raw,
        prepare: async (_db, session) =>
          this.assertPlan(
            await this.scan(input, policy, session),
            expectedDigest,
          ),
      },
    );
    await this.verifyBackup(file, passphrase, plan);
    return {
      file,
      sha256: result.sha256,
      bytes: result.bytes,
      planDigest: plan.digest,
    };
  }
  async verifyBackup(file, passphrase, plan) {
    const resolved = path.resolve(file);
    if (
      path.dirname(resolved) !== this.folder ||
      !/^[a-f0-9-]{36}\.schoolbackup$/.test(path.basename(resolved)) ||
      path.resolve(await fs.realpath(resolved)).toLowerCase() !==
        resolved.toLowerCase()
    )
      fail(
        403,
        "Use an original encrypted archive in the cleanup backup directory.",
      );
    const inventory = [];
    let schema;
    const manifest = await inspectArchive(
      resolved,
      passphrase,
      async (frame) => {
        if (frame.kind === "collection") schema = schemaHash(frame.descriptor);
        if (frame.kind === "endCollection")
          inventory.push({
            name: frame.name,
            count: frame.count,
            sha256: frame.sha256,
            schema,
          });
      },
    );
    if (
      manifest.scope !== "test-data-cleanup-v1" ||
      manifest.database !== plan.database ||
      manifest.planDigest !== plan.digest ||
      manifest.snapshot !== plan.snapshot ||
      snapshotHash(inventory) !== plan.snapshot
    )
      fail(
        409,
        "Encrypted backup does not contain the exact previewed database snapshot.",
      );
    return { file: resolved, sha256: await fileHash(resolved) };
  }
  async execute(
    input,
    {
      ownerId,
      ownerPassword,
      expectedDigest,
      passphrase,
      backupFile,
      confirmation,
      applicationStopped,
    },
  ) {
    // No caller can delete by supplying a boolean alone or skipping the archive.
    if (applicationStopped !== true)
      fail(403, "Stop every application and test writer before cleanup.");
    const plan = await this.preview(input, { ownerId, ownerPassword });
    this.assertPlan(plan, expectedDigest);
    if (confirmation !== plan.confirmation)
      fail(
        403,
        "The exact database, run and snapshot confirmation phrase is required.",
      );
    const archive = await this.verifyBackup(backupFile, passphrase, plan);
    const session = this.client.startSession();
    try {
      return await session.withTransaction(
        async () => {
          const policy = await this.ready(ownerId, ownerPassword, session),
            fresh = await this.scan(input, policy, session);
          this.assertPlan(fresh, expectedDigest);
          // Re-read the archive immediately before the first database mutation.
          const checked = await this.verifyBackup(
            backupFile,
            passphrase,
            fresh,
          );
          if (checked.sha256 !== archive.sha256)
            fail(409, "Backup changed after verification.");
          for (const target of fresh.spec.targets) {
            const filter = {
              _id: new mongoose.Types.ObjectId(target.id),
              schoolId: new mongoose.Types.ObjectId(fresh.spec.schoolId),
              "_testData.synthetic": true,
              "_testData.runId": fresh.spec.runId,
              ...(target.collection === "users"
                ? { role: { $in: ["teacher", "student", "parent"] } }
                : {}),
            };
            const deleted = await this.db
              .collection(target.collection)
              .deleteOne(filter, { session });
            if (deleted.deletedCount !== 1)
              fail(
                409,
                "A test record changed. The cleanup transaction was aborted.",
              );
          }
          await this.db
            .collection("_testDataCleanupAudit")
            .insertOne(
              {
                actorId: new mongoose.Types.ObjectId(ownerId),
                runId: fresh.spec.runId,
                schoolId: new mongoose.Types.ObjectId(fresh.spec.schoolId),
                planDigest: fresh.digest,
                backupSha256: archive.sha256,
                targets: fresh.spec.targets,
                at: new Date(),
              },
              { session },
            );
          return {
            deleted: fresh.total,
            counts: fresh.counts,
            backup: archive,
          };
        },
        { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } },
      );
    } finally {
      await session.endSession();
    }
  }
}
