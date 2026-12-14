import fs from "node:fs";
import { promises as fsp } from "node:fs";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import mongoose from "mongoose";
import bcrypt from "bcrypt";
import {
  exportArchive,
  inspectArchive,
  restoreArchive,
  fileHash,
} from "./backupArchive.js";
import {
  inventory,
  inventoryVersions,
  tenantFilter,
  sourceSelection,
  newSets,
  recordIdentity,
  checkManifest,
  validateRelationships,
} from "./tenantInventory.js";
import { fail } from "./schoolConfiguration.js";
import { LicenseService } from "./licenses.js";
import { backupPreviewRecord } from "./backupPreview.js";
import { TenantBackupScheduler } from "./tenantBackupSchedule.js";
const { BSON } = mongoose.mongo;
const oid = (id) => new mongoose.Types.ObjectId(id);
export class TenantBackupService {
  constructor(
    config,
    {
      client,
      licenses = new LicenseService(config),
      protect,
      now,
      folder = config.TENANT_BACKUP_DIRECTORY ||
        path.resolve(".local/tenant-backups"),
    } = {},
  ) {
    this.client = client;
    this.licenses = licenses;
    this.folder = folder;
    this.config = config;
    this.scheduler = new TenantBackupScheduler(this, { protect, now });
  }
  async ready() {
    if (this.config.TENANT_BACKUPS_ENABLED === false)
      fail(403, "School backups are disabled.");
    this.client ||= mongoose.connection.getClient();
    this.db = this.client.db();
    await fsp.mkdir(this.folder, { recursive: true, mode: 0o700 });
    if (
      (await fsp.realpath(this.folder)).toLowerCase() !==
      path.resolve(this.folder).toLowerCase()
    )
      fail(403, "Redirected backup storage is refused.");
    this.jobs = this.db.collection("_tenantBackupJobs");
    return this;
  }
  file(id) {
    if (!/^[a-f0-9-]{36}$/.test(id)) fail(400, "Invalid school backup ID.");
    return path.join(this.folder, id + ".schooltenant");
  }
  scope(schoolId, actor, replacement = false) {
    return replacement
      ? { actorId: actor._id, mode: "replacement" }
      : { schoolId: oid(schoolId), mode: "school" };
  }
  async job(id, schoolId, actor, replacement = false) {
    await this.ready();
    const row = await this.jobs.findOne({
      _id: id,
      ...this.scope(schoolId, actor, replacement),
    });
    if (!row) fail(404, "School archive not found.");
    return row;
  }
  async audit(schoolId, actor, action, details = {}) {
    await this.db.collection("_tenantBackupAudit").insertOne({
      schoolId: schoolId ? oid(schoolId) : null,
      actorId: actor._id,
      action,
      ...details,
      createdAt: new Date(),
    });
  }
  async owner(schoolId, actor, session) {
    const school = await this.db
      .collection("schools")
      .findOne(
        { _id: oid(schoolId), backupOwnerId: actor._id, status: "active" },
        { session },
      );
    const user = await this.db.collection("users").findOne(
      {
        _id: actor._id,
        schoolId: oid(schoolId),
        role: "school_admin",
        isActive: true,
        mustChangePassword: false,
      },
      { session },
    );
    if (!school || !user)
      fail(
        403,
        "Only this school's designated active backup owner may perform this operation.",
      );
    return school;
  }
  async emptyReplacement(actor) {
    await this.ready();
    const current = await this.db
      .collection("users")
      .findOne({ _id: actor._id, role: "super_admin", isActive: true });
    if (!current || (await this.db.collection("schools").countDocuments({})))
      fail(
        403,
        "Replacement recovery requires an empty installation and a temporary installation owner.",
      );
  }
  async lease(key, work) {
    await this.ready();
    const locks = this.db.collection("_tenantBackupLocks"),
      token = randomUUID();
    try {
      await locks.findOneAndUpdate(
        { _id: key, $or: [{ until: { $lt: new Date() } }, { token: null }] },
        { $set: { token, until: new Date(Date.now() + 120000) } },
        { upsert: true },
      );
    } catch (error) {
      if (error.code === 11000)
        fail(409, "A school backup operation is already running.");
      throw error;
    }
    const heartbeat = setInterval(
      () =>
        locks
          .updateOne(
            { _id: key, token },
            { $set: { until: new Date(Date.now() + 120000) } },
          )
          .catch(() => {}),
      30000,
    );
    heartbeat.unref();
    try {
      return await work();
    } finally {
      clearInterval(heartbeat);
      await locks.updateOne(
        { _id: key, token },
        { $set: { token: null, until: new Date(0) } },
      );
    }
  }
  async create(schoolId, passphrase, actor, kind = "manual") {
    await this.ready();
    return this.lease("school:" + schoolId, async () =>
      this.createUnlocked(schoolId, passphrase, actor, kind),
    );
  }
  async createUnlocked(schoolId, passphrase, actor, kind = "manual") {
    await this.owner(schoolId, actor);
    const id = randomUUID();
    const selection = await sourceSelection(this.db, oid(schoolId));
    const result = await exportArchive(
      this.db,
      this.client,
      this.file(id),
      passphrase,
      { application: "School Management", format: "school-tenant-bson-v1" },
      selection,
    );
    const manifest = await this.inspect(this.file(id), passphrase);
    delete manifest.ownerPasswordHash;
    const row = {
      _id: id,
      mode: "school",
      schoolId: oid(schoolId),
      actorId: actor._id,
      kind,
      status: "complete",
      createdAt: new Date(),
      ...result,
      manifest,
    };
    await this.jobs.insertOne(row);
    await this.audit(schoolId, actor, "archive_created", {
      archiveId: id,
      kind,
    });
    return this.summary(row);
  }
  summary(row) {
    return {
      id: row._id,
      status: row.status,
      kind: row.kind,
      createdAt: row.createdAt,
      schoolCode: row.manifest?.schoolCode,
      schoolName:
        row.manifest?.school?.name || row.manifest?.schools?.[0]?.name,
      archiveCreatedAt: row.manifest?.createdAt,
      totalRecords: row.manifest?.collections?.reduce(
        (total, c) => total + c.count,
        0,
      ),
      bytes: row.bytes,
      sha256: row.sha256,
      stageId: row.stageId,
      collections: row.manifest?.collections,
    };
  }
  async history(schoolId, actor, replacement = false) {
    await this.ready();
    return (
      await this.jobs
        .find(this.scope(schoolId, actor, replacement))
        .sort({ createdAt: -1 })
        .limit(100)
        .toArray()
    ).map((row) => this.summary(row));
  }
  async upload(stream, schoolId, actor, replacement = false) {
    await this.ready();
    const id = randomUUID(),
      file = this.file(id);
    let bytes = 0;
    const limit = new Transform({
      transform(chunk, _enc, cb) {
        bytes += chunk.length;
        cb(
          bytes > 1024 ** 3
            ? Object.assign(
                new Error("School archive exceeds the 1 GiB limit."),
                { status: 413 },
              )
            : null,
          chunk,
        );
      },
    });
    try {
      await pipeline(
        stream,
        limit,
        fs.createWriteStream(file, { flags: "wx", mode: 0o600 }),
      );
    } catch (error) {
      if (error.code !== "EEXIST") await fsp.unlink(file).catch(() => {});
      if (error.status) fail(error.status, error.message);
      throw error;
    }
    const row = {
      _id: id,
      ...this.scope(schoolId, actor, replacement),
      actorId: actor._id,
      status: "uploaded",
      kind: "upload",
      createdAt: new Date(),
      bytes,
      sha256: await fileHash(file),
    };
    await this.jobs.insertOne(row);
    await this.audit(schoolId, actor, "archive_uploaded", { archiveId: id });
    return this.summary(row);
  }
  async checkedFile(row) {
    const file = this.file(row._id),
      stat = await fsp.lstat(file);
    if (
      !stat.isFile() ||
      stat.isSymbolicLink() ||
      stat.size !== row.bytes ||
      (await fileHash(file)) !== row.sha256
    )
      fail(400, "Archive file integrity check failed.");
    return file;
  }
  async inspect(file, passphrase, { preview = false } = {}) {
    const sets = newSets();
    const previews = {};
    let school;
    let current,
      manifest,
      owner,
      count = 0;
    const seen = new Set();
    const result = await inspectArchive(file, passphrase, async (entry) => {
      if (entry.kind === "manifest") {
        manifest = entry.manifest;
        checkManifest(manifest);
      }
      if (entry.kind === "collection") {
        current = entry.descriptor.name;
        if (
          !inventory.has(current) ||
          Object.keys(entry.descriptor.options || {}).length
        )
          fail(400, "Unsupported school archive collection/options.");
        seen.add(current);
      }
      if (entry.kind === "document") {
        if (++count > 1000000)
          fail(400, "School archive exceeds the validation record limit.");
        const row = BSON.deserialize(entry.data, { promoteValues: false });
        recordIdentity(current, row, manifest, sets);
        if (current === "schools") school = backupPreviewRecord(current, row);
        if (preview && (previews[current]?.length || 0) < 5) {
          const sample = backupPreviewRecord(current, row);
          if (sample) (previews[current] ||= []).push(sample);
        }
        if (current === "users" && String(row._id) === manifest.ownerId)
          owner = row;
      }
    });
    if (
      [...inventory.keys()].some(
        (name) =>
          manifest.inventoryVersion >= (inventoryVersions[name] || 1) &&
          !seen.has(name),
      ) ||
      sets.get("schools").size !== 1 ||
      !owner ||
      owner.role !== "school_admin" ||
      !owner.isActive ||
      owner.mustChangePassword
    )
      fail(400, "School archive inventory or recoverable owner is incomplete.");
    await inspectArchive(file, passphrase, async (entry) => {
      if (entry.kind === "collection") current = entry.descriptor.name;
      if (entry.kind === "document")
        validateRelationships(
          current,
          BSON.deserialize(entry.data, { promoteValues: false }),
          manifest,
          sets,
        );
    });
    return {
      ...result,
      school,
      ...(preview ? { previews } : {}),
      ownerPasswordHash: owner.passwordHash,
    };
  }
  async stage(id, schoolId, actor, input, replacement = false) {
    await this.ready();
    return this.lease(
      replacement ? "replacement" : "school:" + schoolId,
      async () => {
        if (replacement) await this.emptyReplacement(actor);
        else await this.owner(schoolId, actor);
        const row = await this.job(id, schoolId, actor, replacement);
        const manifest = await this.inspect(
          await this.checkedFile(row),
          input.passphrase,
        );
        if (
          manifest.schoolCode !== input.schoolCode ||
          (!replacement &&
            (manifest.schoolId !== String(schoolId) ||
              manifest.ownerId !== String(actor._id)))
        )
          fail(
            403,
            "Archive does not belong to this school owner and permanent code.",
          );
        if (!replacement) {
          const school = await this.owner(schoolId, actor);
          if (school.schoolCode !== manifest.schoolCode)
            fail(403, "Permanent school code differs.");
        }
        if (
          replacement &&
          !(await bcrypt.compare(
            input.archiveOwnerPassword || "",
            manifest.ownerPasswordHash,
          ))
        )
          fail(403, "Archived school owner password is incorrect.");
        const stageId = String(new mongoose.Types.ObjectId()),
          database = "school_stage_" + stageId,
          target = this.client.db(database);
        await this.jobs.updateOne(
          { _id: id },
          { $set: { status: "staging", stageId } },
        );
        try {
          await restoreArchive(this.file(id), input.passphrase, target);
          const stored = { ...manifest };
          delete stored.ownerPasswordHash;
          await this.jobs.updateOne(
            { _id: id },
            { $set: { status: "staged", manifest: stored, stageId } },
          );
          await this.audit(schoolId, actor, "archive_staged", {
            archiveId: id,
            stageId,
          });
          return {
            stageId,
            schoolCode: manifest.schoolCode,
            schoolId: manifest.schoolId,
            collections: manifest.collections,
          };
        } catch (error) {
          await this.jobs.updateOne(
            { _id: id },
            { $set: { status: "quarantined" } },
          );
          throw error;
        }
      },
    );
  }
  async verifyStage(db, manifest, session) {
    const actual = (await db.listCollections({}, { nameOnly: true }).toArray())
      .map((c) => c.name)
      .sort();
    if (
      JSON.stringify(actual) !==
      JSON.stringify(manifest.collections.map((c) => c.name).sort())
    )
      fail(409, "Staged collection inventory changed.");
    for (const expected of manifest.collections) {
      let count = 0;
      const hash = createHash("sha256");
      for await (const bytes of db
        .collection(expected.name)
        .find({}, { raw: true, session })
        .sort({ _id: 1 })) {
        hash.update(bytes);
        count++;
      }
      if (count !== expected.count || hash.digest("hex") !== expected.sha256)
        fail(409, "Staged data changed; stage the archive again.");
    }
  }
  async activate(id, schoolId, actor, input, replacement = false) {
    await this.ready();
    return this.lease(
      replacement ? "replacement" : "school:" + schoolId,
      async () => {
        if (replacement) await this.emptyReplacement(actor);
        else await this.owner(schoolId, actor);
        const row = await this.job(id, schoolId, actor, replacement);
        if (row.status !== "staged" || !/^[a-f0-9]{24}$/.test(row.stageId))
          fail(409, "A verified inactive stage is required.");
        const manifest = await this.inspect(
          await this.checkedFile(row),
          input.passphrase,
        );
        if (
          input.schoolCode !== manifest.schoolCode ||
          (!replacement &&
            (manifest.schoolId !== String(schoolId) ||
              manifest.ownerId !== String(actor._id)))
        )
          fail(403, "School identity differs.");
        if (
          replacement &&
          !(await bcrypt.compare(
            input.archiveOwnerPassword || "",
            manifest.ownerPasswordHash,
          ))
        )
          fail(403, "Archived owner password is incorrect.");
        const staged = this.client.db("school_stage_" + row.stageId);
        await this.licenses.writable(manifest.schoolCode);
        await this.verifyStage(staged, manifest);
        const before = replacement
          ? null
          : await this.createUnlocked(
              schoolId,
              input.passphrase,
              actor,
              "pre-restore",
            );
        const session = this.client.startSession();
        try {
          await session.withTransaction(
            async () => {
              if (replacement) {
                // Serialize with first-run setup and other replacement activations.
                await this.db
                  .collection("_desktopInstallation")
                  .updateOne(
                    { _id: "installation" },
                    { $inc: { tenantRecoveryRevision: 1 } },
                    { upsert: true, session },
                  );
                if (
                  await this.db
                    .collection("schools")
                    .countDocuments({}, { session })
                )
                  fail(409, "Replacement installation is no longer empty.");
              } else {
                const school = await this.owner(schoolId, actor, session);
                if (school.schoolCode !== manifest.schoolCode)
                  fail(403, "Permanent school identity changed.");
                await this.db
                  .collection("schools")
                  .updateOne(
                    { _id: oid(schoolId), backupOwnerId: actor._id },
                    { $inc: { configurationRevision: 1 } },
                    { session },
                  );
              }
              await this.verifyStage(staged, manifest, session);
              // Reject collisions rather than remapping permanent IDs or overwriting neighbours.
              const liveVersions = new Map();
              for (const name of inventory.keys()) {
                for await (const doc of staged
                  .collection(name)
                  .find({}, { session })) {
                  const collision = await this.db
                    .collection(name)
                    .findOne({ _id: doc._id }, { session });
                  if (
                    collision &&
                    (replacement ||
                      (name === "users" && collision.role === "super_admin") ||
                      (name === "schools"
                        ? String(collision._id) !== manifest.schoolId
                        : String(collision.schoolId) !== manifest.schoolId))
                  )
                    fail(
                      409,
                      "Record ID collides with another tenant/platform account.",
                    );
                  if (name === "users")
                    liveVersions.set(
                      String(doc._id),
                      Number(collision?.sessionVersion || 0),
                    );
                  if (
                    name === "users" &&
                    (await this.db.collection("users").findOne(
                      {
                        email: doc.email,
                        schoolId: { $ne: oid(manifest.schoolId) },
                      },
                      { session },
                    ))
                  )
                    fail(
                      409,
                      "An account identifier belongs to another tenant/platform account.",
                    );
                }
              }
              for (const actorId of manifest.externalActorIds) {
                const existing = await this.db
                  .collection("users")
                  .findOne({ _id: oid(actorId) }, { session });
                if (existing && existing.role !== "super_admin")
                  fail(409, "A historical actor ID belongs to another school.");
              }
              for (const name of inventory.keys()) {
                // Never delete unscoped users (platform owners) or another school's rows.
                await this.db
                  .collection(name)
                  .deleteMany(tenantFilter(name, oid(manifest.schoolId)), {
                    session,
                  });
                let batch = [];
                for await (const doc of staged
                  .collection(name)
                  .find({}, { session })) {
                  if (name === "users")
                    doc.sessionVersion =
                      Math.max(
                        Number(doc.sessionVersion || 0),
                        liveVersions.get(String(doc._id)) || 0,
                      ) + 1;
                  if (name === "schools") {
                    doc.archiveExternalActorIds = manifest.externalActorIds;
                    doc.configurationRevision =
                      Number(doc.configurationRevision || 0) + 1;
                  }
                  batch.push(doc);
                  if (batch.length === 100) {
                    await this.db
                      .collection(name)
                      .insertMany(batch, { session });
                    batch = [];
                  }
                }
                if (batch.length)
                  await this.db.collection(name).insertMany(batch, { session });
              }
              await this.db
                .collection("_tenantBackupSchedules")
                .updateOne(
                  { _id: manifest.schoolId },
                  {
                    $set: { enabled: false, reconfigureRequired: true },
                    $unset: { protectedSecret: "" },
                  },
                  { session },
                );
              await this.jobs.updateOne(
                { _id: id, status: "staged" },
                {
                  $set: {
                    status: "activated",
                    activatedAt: new Date(),
                    preRestoreId: before?.id || null,
                  },
                },
                { session },
              );
              await this.db.collection("_tenantBackupAudit").insertOne(
                {
                  schoolId: oid(manifest.schoolId),
                  actorId: actor._id,
                  action: "stage_activated",
                  archiveId: id,
                  stageId: row.stageId,
                  preRestoreId: before?.id || null,
                  reason: input.reason,
                  createdAt: new Date(),
                },
                { session },
              );
            },
            { writeConcern: { w: "majority", j: true } },
          );
        } finally {
          await session.endSession();
        }
        return {
          schoolId: manifest.schoolId,
          schoolCode: manifest.schoolCode,
          preRestoreId: before?.id || null,
          signInAgain: true,
        };
      },
    );
  }
}
