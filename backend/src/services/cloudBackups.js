import { EmailVerification } from "./emailVerification.js";
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { Readable } from "node:stream";
import { z } from "zod";
import { fail } from "./schoolConfiguration.js";
import {
  CHUNK_BYTES,
  MAX_CLOUD_ARCHIVE,
  hash,
  equal,
  recoveryProof,
  verifyBackupRequest,
  signBackupRequest,
  backupRpc,
  sendBackupMail,
  schoolCodeInput,
  recoveryKeyInput,
} from "./cloudBackupProtocol.js";

const uuid = z.uuid(),
  digest = z.string().regex(/^[a-f0-9]{64}$/);
const keyInput = z.object({ keyId: uuid, proof: digest }).strict();
const emailInput = z
  .string()
  .trim()
  .email()
  .max(254)
  .transform((v) => v.toLowerCase());
export class CloudBackupService {
  constructor(
    config,
    {
      db,
      tenantBackups,
      transport = backupRpc,
      mail = sendBackupMail,
      now = () => new Date(),
    } = {},
  ) {
    Object.assign(this, {
      config,
      database: db,
      tenantBackups,
      transport,
      mail,
      now,
    });
  }
  get db() {
    return this.database || mongoose.connection.db;
  }
  collection(name) {
    return this.db.collection(
      "_cloudBackup" + name,
      this.config.CLOUD_BACKUP_MODE === "vault"
        ? { writeConcern: { w: "majority", j: true, wtimeoutMS: 10000 } }
        : {},
    );
  }
  mode(mode) {
    if (this.config.CLOUD_BACKUP_MODE !== mode)
      fail(404, "Cloud backup service is disabled.");
  }
  async ready() {
    this.indexes ||= Promise.all([
      ...["Challenges", "Limits", "Requests", "Grants"].map((name) =>
        this.collection(name).createIndex(
          { expiresAt: 1 },
          { expireAfterSeconds: 0 },
        ),
      ),
      this.collection("Archives").createIndex({
        schoolCode: 1,
        status: 1,
        createdAt: -1,
      }),
    ]);
    await this.indexes;
  }
  get verification() {
    return new EmailVerification({
      collection: (name) => this.collection(name),
      send: (message) => this.mail(this.config, message),
      now: this.now,
    });
  }
  challenge(...args) {
    return this.verification.challenge(...args);
  }
  consume(...args) {
    return this.verification.consume(...args);
  }
  throttle(...args) {
    return this.verification.throttle(...args);
  }
  async rpc(input) {
    this.mode("vault");
    await this.ready();
    const packet = verifyBackupRequest(this.config, input, this.now());
    const { schoolCode, operation, payload } = packet;
    // Reject signed replay before any state change, including mail sends.
    try {
      await this.collection("Requests").insertOne({
        _id: packet.requestId,
        expiresAt: new Date(+this.now() + 180000),
      });
    } catch (e) {
      if (e.code === 11000)
        fail(409, "Cloud request was already processed; refresh status.");
      throw e;
    }
    const settings = this.collection("Settings"),
      state = await settings.findOne({ _id: schoolCode });
    if (operation === "status")
      return {
        email: state?.email || null,
        keyId: state?.keyId || null,
        storage: "mongodb",
        schoolCode,
        maxArchiveBytes: MAX_CLOUD_ARCHIVE,
        backups: await this.list(schoolCode, undefined, true),
      };
    if (operation === "email.request") {
      const { email } = z.object({ email: emailInput }).strict().parse(payload);
      await this.throttle(schoolCode);
      return this.challenge(schoolCode, email, "email enrollment");
    }
    if (operation === "email.confirm") {
      const challenge = await this.consume(
        payload,
        schoolCode,
        "email enrollment",
      );
      await settings.updateOne(
        { _id: schoolCode },
        { $set: { email: challenge.email, authVersion: randomUUID() } },
        { upsert: true },
      );
      return { verified: true };
    }
    if (operation === "key.add") {
      const key = keyInput.parse(payload);
      if (!state?.email) fail(409, "Verify a recovery email first.");
      await settings.updateOne(
        { _id: schoolCode },
        { $set: { ...key, authVersion: randomUUID() } },
      );
      return { keyId: key.keyId };
    }
    if (operation === "key.check") {
      const key = keyInput.parse(payload);
      return {
        valid: state?.keyId === key.keyId && equal(state?.proof, key.proof),
      };
    }
    if (operation === "key.revoke") {
      await settings.updateOne(
        { _id: schoolCode },
        { $unset: { keyId: "", proof: "" } },
      );
      return { revoked: true };
    }
    if (!state?.keyId) fail(409, "Register a recovery key first.");
    if (operation === "upload.begin") {
      const info = z
        .object({
          id: uuid,
          keyId: uuid,
          bytes: z.number().int().min(1).max(MAX_CLOUD_ARCHIVE),
          sha256: digest,
        })
        .strict()
        .parse(payload);
      if (info.keyId !== state.keyId)
        fail(403, "Recovery key has been revoked.");
      const existing = await this.collection("Archives").findOne({
        _id: info.id,
      });
      if (
        existing &&
        (existing.schoolCode !== schoolCode ||
          existing.sha256 !== info.sha256 ||
          existing.bytes !== info.bytes ||
          existing.keyId !== info.keyId)
      )
        fail(409, "Archive identity conflict.");
      if (!existing) {
        if (
          (await this.collection("Archives").countDocuments({ schoolCode })) >=
          100
        )
          fail(409, "Cloud archive quota reached.");
        await this.collection("Archives").insertOne({
          _id: info.id,
          ...info,
          schoolCode,
          createdAt: this.now(),
          status: "uploading",
        });
      }
      return { id: info.id };
    }
    const { id } = z.object({ id: uuid }).passthrough().parse(payload);
    const archive = await this.collection("Archives").findOne({
      _id: id,
      schoolCode,
      keyId: state.keyId,
    });
    if (!archive) fail(404, "Cloud archive not found.");
    if (operation === "upload.chunk") {
      const part = z
        .object({
          id: uuid,
          index: z.number().int().min(0),
          data: z
            .string()
            .max(Math.ceil(CHUNK_BYTES / 3) * 4)
            .regex(/^[A-Za-z0-9+/]+={0,2}$/),
        })
        .strict()
        .parse(payload);
      const data = Buffer.from(part.data, "base64"),
        count = Math.ceil(archive.bytes / CHUNK_BYTES);
      if (
        part.index >= count ||
        data.length !==
          Math.min(CHUNK_BYTES, archive.bytes - part.index * CHUNK_BYTES) ||
        data.toString("base64") !== part.data
      )
        fail(400, "Invalid archive chunk.");
      const chunkId = `${id}:${part.index}`,
        chunks = this.collection("Chunks");
      await chunks.updateOne(
        { _id: chunkId },
        { $setOnInsert: { schoolCode, data: part.data, hash: hash(data) } },
        { upsert: true },
      );
      if ((await chunks.findOne({ _id: chunkId })).hash !== hash(data))
        fail(409, "Chunk conflicts with retained upload.");
      return { accepted: true };
    }
    if (operation === "upload.finish") {
      z.object({ id: uuid }).strict().parse(payload);
      const data = await this.archiveData(archive);
      if (hash(data) !== archive.sha256)
        fail(400, "Cloud archive integrity check failed.");
      await this.collection("Archives").updateOne(
        { _id: id },
        { $set: { status: "complete" } },
      );
      return {
        complete: true,
        id,
        bytes: archive.bytes,
        sha256: archive.sha256,
        storage: "mongodb",
      };
    }
    fail(400, "Unsupported cloud operation.");
  }
  async archiveData(archive) {
    const count = Math.ceil(archive.bytes / CHUNK_BYTES),
      chunks = new Array(count);
    const ids = Array.from(
      { length: count },
      (_, index) => `${archive._id}:${index}`,
    );
    for await (const chunk of this.collection("Chunks")
      .find({ _id: { $in: ids }, schoolCode: archive.schoolCode })
      .batchSize(8)) {
      const index = Number(chunk._id.slice(archive._id.length + 1));
      chunks[index] = Buffer.from(chunk.data, "base64");
    }
    for (let index = 0; index < count; index++)
      if (!chunks[index]) fail(409, "Cloud archive upload is incomplete.");
    const data = Buffer.concat(chunks);
    if (data.length !== archive.bytes || hash(data) !== archive.sha256)
      fail(400, "Cloud archive integrity check failed.");
    return data;
  }
  async list(schoolCode, keyId, includeIncomplete = false) {
    return this.collection("Archives")
      .find(
        {
          schoolCode,
          ...(!includeIncomplete ? { status: "complete" } : {}),
          ...(keyId ? { keyId } : {}),
        },
        {
          projection: {
            _id: 1,
            keyId: 1,
            bytes: 1,
            sha256: 1,
            createdAt: 1,
            status: 1,
          },
        },
      )
      .sort({ createdAt: -1 })
      .limit(100)
      .toArray();
  }
  async recover(operation, input) {
    this.mode("vault");
    await this.ready();
    const identity = z
      .object({ schoolCode: schoolCodeInput, ...keyInput.shape })
      .passthrough()
      .parse(input);
    const state = await this.collection("Settings").findOne({
      _id: identity.schoolCode,
      keyId: identity.keyId,
    });
    if (!state?.email || !equal(state.proof, identity.proof))
      fail(403, "Recovery authorization failed.");
    await this.throttle("recovery:" + identity.schoolCode + ":" + operation);
    if (operation === "request")
      return this.challenge(
        identity.schoolCode,
        state.email,
        "archive recovery",
        state.keyId,
      );
    if (operation === "confirm") {
      const challenge = await this.consume(
        { challengeId: input.challengeId, code: input.code },
        identity.schoolCode,
        "archive recovery",
      );
      if (challenge.keyId !== state.keyId || challenge.email !== state.email)
        fail(403, "Recovery verification has changed.");
      const token = randomUUID();
      await this.collection("Grants").insertOne({
        _id: hash(token),
        schoolCode: identity.schoolCode,
        keyId: state.keyId,
        authVersion: state.authVersion,
        expiresAt: new Date(+this.now() + 600000),
      });
      return {
        token,
        backups: await this.list(identity.schoolCode, state.keyId),
      };
    }
    fail(400, "Unsupported recovery operation.");
  }
  async recoveryChunk(input) {
    this.mode("vault");
    const p = z
      .object({
        token: uuid,
        id: uuid,
        index: z
          .number()
          .int()
          .min(0)
          .max(MAX_CLOUD_ARCHIVE / CHUNK_BYTES),
      })
      .strict()
      .parse(input);
    const grant = await this.collection("Grants").findOne({
      _id: hash(p.token),
      expiresAt: { $gt: this.now() },
    });
    const state =
      grant &&
      (await this.collection("Settings").findOne({
        _id: grant.schoolCode,
        keyId: grant.keyId,
        authVersion: grant.authVersion,
      }));
    const archive =
      state &&
      (await this.collection("Archives").findOne({
        _id: p.id,
        schoolCode: grant.schoolCode,
        keyId: grant.keyId,
        status: "complete",
      }));
    if (!archive) fail(403, "Recovery authorization failed.");
    const chunk = await this.collection("Chunks").findOne({
      _id: `${p.id}:${p.index}`,
      schoolCode: grant.schoolCode,
    });
    if (!chunk) fail(404, "Archive chunk not found.");
    return { data: chunk.data, bytes: archive.bytes, sha256: archive.sha256 };
  }
  async owner(actor) {
    this.mode("source");
    if (actor.role !== "school_admin" || !actor.schoolId)
      fail(
        403,
        "Only the designated school backup owner may perform this operation.",
      );
    await this.tenantBackups.ready();
    const school = await this.tenantBackups.owner(
      String(actor.schoolId),
      actor,
    );
    const peer = this.config.CLOUD_BACKUP_PEERS.find(
      (p) => p.schoolId === String(actor.schoolId),
    );
    const actual =
      school ||
      (await this.db.collection("schools").findOne({ _id: actor.schoolId }));
    if (!peer || peer.schoolCode !== actual.schoolCode)
      fail(403, "School is not paired for cloud backups.");
    return peer;
  }
  async machine(actor, operation, payload) {
    const peer = await this.owner(actor);
    return this.transport(
      this.config.CLOUD_BACKUP_URL,
      signBackupRequest(peer, operation, payload, this.now()),
    );
  }
  async upload(actor, key, archiveId) {
    recoveryKeyInput.parse(key);
    const peer = await this.owner(actor),
      proof = recoveryProof(peer.schoolCode, key);
    if (!(await this.machine(actor, "key.check", proof)).valid)
      fail(403, "Recovery key is not registered.");
    let archive;
    if (archiveId) {
      uuid.parse(archiveId);
      const previous = await this.tenantBackups.job(
        archiveId,
        String(actor.schoolId),
        actor,
      );
      const manifest = await this.tenantBackups.inspect(
        await this.tenantBackups.checkedFile(previous),
        key,
      );
      if (
        manifest.schoolCode !== peer.schoolCode ||
        manifest.ownerId !== String(actor._id)
      )
        fail(403, "Archive belongs to a different school owner.");
      archive = this.tenantBackups.summary(previous);
    } else
      archive = await this.tenantBackups.create(
        String(actor.schoolId),
        key,
        actor,
        "cloud",
      );
    const row = await this.tenantBackups.job(
      archive.id,
      String(actor.schoolId),
      actor,
    );
    const file = await this.tenantBackups.checkedFile(row);
    if (archive.bytes > MAX_CLOUD_ARCHIVE)
      fail(
        413,
        "Cloud archives are limited to 64 MiB. The local archive remains available.",
      );
    await this.machine(actor, "upload.begin", {
      id: archive.id,
      keyId: proof.keyId,
      bytes: archive.bytes,
      sha256: archive.sha256,
    });
    const handle = await fs.open(file, "r");
    try {
      for (
        let index = 0;
        index < Math.ceil(archive.bytes / CHUNK_BYTES);
        index++
      ) {
        const buffer = Buffer.alloc(
          Math.min(CHUNK_BYTES, archive.bytes - index * CHUNK_BYTES),
        );
        const { bytesRead } = await handle.read(
          buffer,
          0,
          buffer.length,
          index * CHUNK_BYTES,
        );
        if (bytesRead !== buffer.length)
          fail(400, "Local archive changed during upload.");
        await this.machine(actor, "upload.chunk", {
          id: archive.id,
          index,
          data: buffer.toString("base64"),
        });
      }
    } finally {
      await handle.close();
    }
    return this.machine(actor, "upload.finish", { id: archive.id });
  }
  async importRecovery(actor, input) {
    this.mode("source");
    const p = z
      .object({
        token: uuid,
        id: uuid,
        schoolCode: schoolCodeInput,
        recoveryKey: recoveryKeyInput,
      })
      .strict()
      .parse(input);
    const chunks = [];
    let metadata;
    for (let index = 0; ; index++) {
      const part = await this.transport(this.config.CLOUD_BACKUP_URL, {
        kind: "recovery",
        operation: "chunk",
        payload: { token: p.token, id: p.id, index },
      });
      const info = z
        .object({
          data: z.string().max(Math.ceil(CHUNK_BYTES / 3) * 4),
          bytes: z.number().int().min(1).max(MAX_CLOUD_ARCHIVE),
          sha256: digest,
        })
        .strict()
        .parse(part);
      metadata ||= info;
      if (metadata.bytes !== info.bytes || metadata.sha256 !== info.sha256)
        fail(400, "Archive changed during recovery.");
      const data = Buffer.from(info.data, "base64");
      if (
        data.length !== Math.min(CHUNK_BYTES, info.bytes - index * CHUNK_BYTES)
      )
        fail(400, "Invalid recovery chunk.");
      chunks.push(data);
      if ((index + 1) * CHUNK_BYTES >= info.bytes) break;
    }
    const data = Buffer.concat(chunks);
    if (hash(data) !== metadata.sha256)
      fail(400, "Recovered archive integrity check failed.");
    const result = await this.tenantBackups.upload(
      Readable.from([data]),
      null,
      actor,
      true,
    );
    const manifest = await this.tenantBackups.inspect(
      this.tenantBackups.file(result.id),
      p.recoveryKey,
    );
    if (manifest.schoolCode !== p.schoolCode)
      fail(403, "Recovered school identity does not match.");
    return result;
  }
}
