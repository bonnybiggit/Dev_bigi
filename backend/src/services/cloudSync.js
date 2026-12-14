import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { portalProjection, validateProjection } from "./cloudProjection.js";
import {
  MAX_AGE,
  sealSnapshot,
  openSnapshot,
  packetHash,
  sendPacket,
} from "./cloudProtocol.js";
import { fail } from "./schoolConfiguration.js";
import { LicenseService } from "./licenses.js";
const EJSON = mongoose.mongo.BSON.EJSON;
const oid = (s) => new mongoose.Types.ObjectId(s);
export async function assertReplicaFresh(config, schoolId) {
  if (config.CLOUD_SYNC_MODE !== "receiver") return null;
  const peer = config.CLOUD_SYNC_PEERS?.find(
    (p) => p.schoolId === String(schoolId),
  );
  const row =
    peer &&
    (await mongoose.connection.db.collection("_cloudSyncReplica").findOne({
      _id: String(schoolId),
      sourceId: peer.sourceId,
      schoolCode: peer.schoolCode,
    }));
  if (
    !row ||
    Date.now() - row.capturedAt.getTime() > MAX_AGE ||
    row.capturedAt.getTime() > Date.now() + 30000
  )
    fail(
      503,
      "Remote school access is unavailable until a fresh school-server synchronization arrives.",
      "CLOUD_REPLICA_STALE",
    );
  return row.capturedAt;
}
export function replicaFreshness(row, now = new Date()) {
  const capturedAt = row?.capturedAt ? new Date(row.capturedAt) : null;
  const age = capturedAt ? +now - +capturedAt : null;
  return {
    syncedAt: capturedAt?.toISOString() || null,
    appliedAt: row?.appliedAt || null,
    revision: row?.revision || 0,
    ageSeconds: age === null ? null : Math.max(0, Math.floor(age / 1000)),
    expiresAt: capturedAt
      ? new Date(+capturedAt + MAX_AGE).toISOString()
      : null,
    maxAgeSeconds: MAX_AGE / 1000,
    stale: age === null || age > MAX_AGE || age < -30000,
  };
}
export class CloudSyncService {
  constructor(
    config,
    { db, transport = sendPacket, now = () => new Date() } = {},
  ) {
    this.config = config;
    this.database = db;
    this.transport = transport;
    this.now = now;
  }
  get db() {
    return this.database || mongoose.connection.db;
  }
  get state() {
    return this.db.collection("_cloudSyncSource");
  }
  peer(schoolId) {
    const peer = this.config.CLOUD_SYNC_PEERS?.find(
      (p) => p.schoolId === String(schoolId),
    );
    if (!peer) fail(403, "School is not paired for cloud synchronization.");
    return peer;
  }
  async owner(user) {
    if (this.config.CLOUD_SYNC_MODE !== "source")
      fail(404, "Cloud source synchronization is disabled.");
    const school = await this.db
      .collection("schools")
      .findOne({ _id: user.schoolId });
    const currentUser = await this.db.collection("users").findOne({
      _id: user._id,
      schoolId: user.schoolId,
      role: "school_admin",
      isActive: true,
      mustChangePassword: { $ne: true },
      sessionVersion: user.sessionVersion || 0,
    });
    if (
      user.role !== "school_admin" ||
      !currentUser ||
      !school ||
      String(school.backupOwnerId) !== String(user._id)
    )
      fail(
        403,
        "Only the designated school administrator may control cloud synchronization.",
      );
    const peer = this.peer(user.schoolId);
    if (school.schoolCode !== peer.schoolCode)
      fail(409, "Permanent school identity does not match cloud pairing.");
    return peer;
  }
  async status(schoolId) {
    const row = await this.state.findOne({ _id: String(schoolId) });
    return {
      enabled: row?.enabled === true,
      revision: row?.revision || 0,
      status: row?.enabled ? row.status : "disabled",
      lastError: row?.lastError || null,
      pending: Boolean(row?.pending),
      attempts: row?.attempts || 0,
      lastSuccess: row?.lastSuccess || null,
      nextAttempt: row?.nextAttempt || null,
      paired: Boolean(
        this.config.CLOUD_SYNC_PEERS?.some(
          (p) => p.schoolId === String(schoolId),
        ),
      ),
      schoolCode:
        this.config.CLOUD_SYNC_PEERS?.find(
          (p) => p.schoolId === String(schoolId),
        )?.schoolCode || null,
      portalUrl: this.config.CLOUD_SYNC_URL
        ? `${this.config.CLOUD_SYNC_URL}/portals?school=${encodeURIComponent(String(schoolId))}`
        : null,
      lastCapturedAt: row?.lastCapturedAt || row?.pending?.capturedAt || null,
      pendingSince: row?.pending?.capturedAt || null,
      expiresAt: row?.lastCapturedAt
        ? new Date(+new Date(row.lastCapturedAt) + MAX_AGE)
        : null,
      refreshDue: Boolean(
        row?.lastCapturedAt &&
        +this.now() - +new Date(row.lastCapturedAt) > MAX_AGE - 60000,
      ),
      endpoint: this.config.CLOUD_SYNC_URL,
    };
  }
  async setEnabled(user, enabled) {
    const peer = await this.owner(user);
    const current = await this.state.findOne({ _id: peer.schoolId });
    if (current?.sourceId && current.sourceId !== peer.sourceId)
      fail(
        409,
        "Cloud source identity changed; operator reconciliation is required.",
      );
    await this.state.updateOne(
      { _id: peer.schoolId },
      {
        $set: {
          enabled,
          sourceId: peer.sourceId,
          enabledBy: user._id,
          nextAttempt: this.now(),
          status: enabled
            ? current?.status === "conflict"
              ? "conflict"
              : "ready"
            : "disabled",
        },
        $setOnInsert: { revision: 0, attempts: 0 },
      },
      { upsert: true, writeConcern: { w: "majority", j: true } },
    );
    return this.status(peer.schoolId);
  }
  async replicaStatus(schoolId) {
    const peer = this.config.CLOUD_SYNC_PEERS?.find(
      (p) => p.schoolId === String(schoolId),
    );
    const row =
      peer &&
      (await this.db.collection("_cloudSyncReplica").findOne({
        _id: String(schoolId),
        sourceId: peer.sourceId,
        schoolCode: peer.schoolCode,
      }));
    return {
      mode: "receiver",
      readOnly: true,
      schoolId: String(schoolId),
      paired: Boolean(peer),
      ...replicaFreshness(row, this.now()),
    };
  }
  async receiverReady() {
    if (this.config.CLOUD_SYNC_MODE !== "receiver")
      fail(404, "Cloud receiver is disabled.");
    const roles = this.db.collection("_cloudSyncRole");
    if (await roles.findOne({ _id: "receiver" })) return;
    if (
      (await this.db.collection("schools").countDocuments()) ||
      (await this.db.collection("users").countDocuments())
    )
      fail(
        409,
        "Cloud receiver requires its own empty database; existing installations cannot be adopted.",
      );
    await roles.updateOne(
      { _id: "receiver" },
      { $setOnInsert: { createdAt: this.now() } },
      { upsert: true },
    );
  }
  async receive(input) {
    if (this.config.CLOUD_SYNC_MODE !== "receiver")
      fail(404, "Cloud receiver is disabled.");
    const { packet, data, peer } = openSnapshot(this.config, input),
      digest = packetHash(packet);
    if (packet.revision !== packet.base + 1)
      fail(409, "Cloud sequence is invalid.");
    await this.receiverReady();
    let payload;
    try {
      payload = EJSON.parse(data);
    } catch {
      fail(400, "Invalid cloud snapshot encoding.");
    }
    validateProjection(payload, peer);
    const transaction = this.db.client.startSession();
    let result;
    try {
      await transaction.withTransaction(
        async () => {
          const meta = this.db.collection("_cloudSyncReplica"),
            current = await meta.findOne(
              { _id: peer.schoolId },
              { session: transaction },
            );
          if (
            current?.revision === packet.revision &&
            current.packetId === packet.packetId &&
            current.digest === digest
          ) {
            result = {
              revision: current.revision,
              packetId: current.packetId,
              digest,
            };
            return;
          }
          if (
            (current?.revision || 0) !== packet.base ||
            (current && current.sourceId !== peer.sourceId)
          )
            fail(409, "Cloud revision conflict; no data was overwritten.");
          const capturedAt = new Date(packet.capturedAt),
            age = this.now() - capturedAt;
          if (age > MAX_AGE)
            fail(
              410,
              "Cloud packet expired before application; capture a fresh snapshot.",
            );
          if (age < -30000)
            fail(400, "Cloud source clock is ahead of the receiver.");
          if (current && capturedAt < current.capturedAt)
            fail(409, "Cloud capture time moved backwards.");
          for (const [name, rows] of Object.entries(payload)) {
            const collection = this.db.collection(
              mongoose.model(name).collection.name,
            );
            const own =
              name === "School"
                ? { _id: oid(peer.schoolId) }
                : { schoolId: oid(peer.schoolId) };
            if (
              rows.length &&
              (await collection.findOne(
                {
                  _id: { $in: rows.map((r) => r._id) },
                  ...(name === "School"
                    ? { schoolCode: { $ne: peer.schoolCode } }
                    : { schoolId: { $ne: oid(peer.schoolId) } }),
                },
                { session: transaction },
              ))
            )
              fail(409, "Cloud record identity collides with another school.");
            if (
              name === "School" &&
              !current &&
              (await collection.findOne(own, { session: transaction }))
            )
              fail(409, "Cloud school already exists outside this pairing.");
            await collection.deleteMany(own, { session: transaction });
            if (rows.length)
              await collection.insertMany(
                name === "School"
                  ? rows.map(({ portalLicense: _license, ...row }) => row)
                  : rows,
                { session: transaction },
              );
          }
          await meta.replaceOne(
            { _id: peer.schoolId },
            {
              _id: peer.schoolId,
              sourceId: peer.sourceId,
              schoolCode: peer.schoolCode,
              revision: packet.revision,
              packetId: packet.packetId,
              digest,
              capturedAt,
              appliedAt: this.now(),
              license: payload.School[0].portalLicense || null,
            },
            { session: transaction, upsert: true },
          );
          result = {
            revision: packet.revision,
            packetId: packet.packetId,
            digest,
          };
        },
        {
          readConcern: { level: "snapshot" },
          writeConcern: { w: "majority", j: true },
        },
      );
      return result;
    } finally {
      await transaction.endSession();
    }
  }
  async push(schoolId, manual = false) {
    if (this.config.CLOUD_SYNC_MODE !== "source")
      fail(404, "Cloud source is disabled.");
    const peer = this.peer(schoolId),
      lease = randomUUID(),
      now = this.now();
    const row = await this.state.findOneAndUpdate(
      {
        _id: peer.schoolId,
        enabled: true,
        status: { $nin: ["conflict", "blocked"] },
        $and: [
          {
            $or: [
              { leaseUntil: { $lte: now } },
              { leaseUntil: { $exists: false } },
            ],
          },
          ...(manual
            ? []
            : [
                {
                  $or: [
                    { nextAttempt: { $lte: now } },
                    { nextAttempt: { $exists: false } },
                  ],
                },
              ]),
        ],
      },
      { $set: { lease, leaseUntil: new Date(+now + 120000) } },
      { returnDocument: "after" },
    );
    if (!row) return this.status(peer.schoolId);
    try {
      if (row.sourceId !== peer.sourceId)
        fail(409, "Cloud source identity changed.");
      const school = await this.db
        .collection("schools")
        .findOne({ _id: oid(peer.schoolId) });
      if (!school || school.schoolCode !== peer.schoolCode)
        fail(409, "School identity changed.");
      if (
        row.enabledBy &&
        String(row.enabledBy) !== String(school.backupOwnerId)
      )
        fail(403, "Synchronization consent owner changed.");
      if (
        !(await this.db.collection("users").findOne({
          _id: school.backupOwnerId,
          schoolId: school._id,
          role: "school_admin",
          isActive: true,
          mustChangePassword: { $ne: true },
        }))
      )
        fail(403, "Synchronization consent owner is inactive.");
      let packet = row.pending;
      if (!packet) {
        const transaction = this.db.client.startSession();
        try {
          await transaction.withTransaction(
            async () => {
              const capturedAt = this.now();
              const payload = await portalProjection(
                oid(peer.schoolId),
                transaction,
                this.db,
              );
              const license = await new LicenseService(this.config, {
                db: this.db,
                now: this.now,
              }).status(peer.schoolCode);
              payload.School[0].portalLicense = {
                state: license.state,
                readOnly: Boolean(license.readOnly),
                expiresAt: license.license?.expiresAt || null,
                reminder: license.reminder || null,
              };
              validateProjection(payload, peer);
              packet = sealSnapshot(
                peer,
                row.revision || 0,
                EJSON.stringify(payload),
                capturedAt,
              );
              const saved = await this.state.updateOne(
                { _id: peer.schoolId, lease, enabled: true },
                { $set: { pending: packet } },
                { session: transaction },
              );
              if (!saved.matchedCount)
                fail(409, "Cloud synchronization settings changed.");
            },
            {
              readConcern: { level: "snapshot" },
              writeConcern: { w: "majority", j: true },
            },
          );
        } finally {
          await transaction.endSession();
        }
      }
      // Persist the exact encrypted packet before sending. Lost acknowledgements
      // replay the same identity and ciphertext, never a second logical write.
      const ack = await this.transport(this.config.CLOUD_SYNC_URL, packet);
      if (
        ack.revision !== packet.revision ||
        ack.packetId !== packet.packetId ||
        ack.digest !== packetHash(packet)
      )
        throw new Error("Invalid cloud acknowledgement.");
      await this.state.updateOne(
        { _id: peer.schoolId, lease },
        {
          $set: {
            revision: packet.revision,
            attempts: 0,
            lastSuccess: this.now(),
            lastCapturedAt: new Date(packet.capturedAt),
            status: "synchronized",
            lastError: null,
            nextAttempt: new Date(
              +this.now() +
                (+this.now() - +new Date(packet.capturedAt) > MAX_AGE - 60000
                  ? 0
                  : 60000),
            ),
          },
          $unset: { pending: "" },
        },
      );
    } catch (error) {
      const attempts = (row.attempts || 0) + 1;
      await this.state.updateOne(
        { _id: peer.schoolId, lease },
        {
          $set: {
            attempts,
            status:
              error.status === 409
                ? "conflict"
                : [400, 403, 413].includes(error.status)
                  ? "blocked"
                  : "retrying",
            lastError:
              error.status === 409
                ? "CLOUD_CONFLICT"
                : error.status === 413
                  ? "SNAPSHOT_TOO_LARGE"
                  : error.status === 410
                    ? "EXPIRED_SNAPSHOT"
                    : [400, 403].includes(error.status)
                      ? "PAIRING_OR_DATA_REJECTED"
                      : "CLOUD_UNAVAILABLE",
            nextAttempt: new Date(
              +this.now() +
                (error.status === 410
                  ? 0
                  : Math.min(300000, 1000 * 2 ** Math.min(attempts, 9))),
            ),
          },
          ...(error.status === 410 ? { $unset: { pending: "" } } : {}),
        },
      );
    } finally {
      await this.state.updateOne(
        { _id: peer.schoolId, lease },
        { $unset: { lease: "", leaseUntil: "" } },
      );
    }
    return this.status(peer.schoolId);
  }
  start() {
    if (this.config.CLOUD_SYNC_MODE !== "source")
      return () => Promise.resolve();
    let stopped = false,
      active = null;
    const tick = () => {
      if (stopped || active) return;
      active = (async () => {
        for (const peer of this.config.CLOUD_SYNC_PEERS || []) {
          if (stopped) break;
          try {
            const result = await this.push(peer.schoolId);
            if (
              result.enabled &&
              ((result.refreshDue &&
                !result.pending &&
                result.status === "synchronized") ||
                result.lastError === "EXPIRED_SNAPSHOT")
            )
              await this.push(peer.schoolId);
          } catch {
            /* LAN operation never depends on cloud availability. */
          }
        }
      })().finally(() => {
        active = null;
      });
    };
    const timer = setInterval(tick, 15000);
    timer.unref();
    tick();
    return async () => {
      stopped = true;
      clearInterval(timer);
      await active;
    };
  }
}
