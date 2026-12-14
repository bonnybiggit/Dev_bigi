import mongoose from "mongoose";
import { randomBytes, sign, verify } from "node:crypto";
import { z } from "zod";
import { Announcement } from "../models/Announcement.js";
import { User } from "../models/User.js";
import { cloudJson } from "./cloudProtocol.js";
import { fail } from "./schoolConfiguration.js";
import { OwnerConsoleService } from "./ownerConsole.js";
import { messageProof, validMessageProof } from "./ownerMessageProtocol.js";
const id = z.string().regex(/^[a-f0-9]{24}$/);
const message = z
  .object({
    _id: id,
    title: z.string().min(2).max(160),
    body: z.string().min(1).max(10000),
    authorName: z.string().min(1).max(160),
    createdBy: id,
    recipientIds: z.array(id).max(200),
    publishAt: z.iso.datetime(),
    expiresAt: z.iso.datetime().nullable(),
    updatedAt: z.iso.datetime(),
    revision: z.number().int().min(1),
    status: z.enum(["published", "withdrawn"]),
  })
  .strict();
const view = (row) => ({
  _id: String(row._id),
  title: row.title,
  body: row.body,
  authorName: row.authorName,
  createdBy: String(row.createdBy),
  recipientIds: row.recipientIds.map(String),
  publishAt: row.publishAt.toISOString(),
  expiresAt: row.expiresAt?.toISOString() || null,
  updatedAt: row.updatedAt.toISOString(),
  revision: row.revision,
  status: row.status,
});
export class OwnerMessageService {
  constructor(
    config,
    licenses,
    { send = cloudJson, now = () => new Date() } = {},
  ) {
    Object.assign(this, { config, licenses, send, now });
    this.pending = new Map();
    this.next = new Map();
  }
  async exchange(input) {
    if (this.config.LICENSE_MODE !== "issuer" || this.config.DESKTOP_MODE)
      fail(404, "Owner messaging issuer is disabled.");
    const p = z
      .object({
        token: z.string().max(12000),
        nonce: z.string().regex(/^[a-f0-9]{64}$/),
        issuedAt: z.iso.datetime(),
        signature: z.string().regex(/^[a-f0-9]{64}$/),
      })
      .strict()
      .parse(input);
    const license = this.licenses.decode(p.token);
    const peer = this.config.OWNER_MESSAGE_PEERS?.find(
      (peer) =>
        peer.schoolCode === license.schoolCode &&
        peer.installationId === license.installationId,
    );
    if (!validMessageProof(peer, p, this.now()))
      fail(403, "Owner message pairing authentication failed.");
    const ledger = await this.licenses
      .table("Issuer")
      .findOne({ _id: license.schoolCode });
    if (
      !ledger ||
      ledger.payload.licenseId !== license.licenseId ||
      ledger.payload.installationId !== license.installationId
    )
      fail(403, "Current installation pairing is required.");
    const school = await new OwnerConsoleService(this.licenses).school(
      license.schoolCode,
    );
    if (!school || school.status !== "active")
      fail(403, "School is unavailable.");
    const rows = await this.licenses
      .table("OwnerMessages")
      .find({
        schoolCode: license.schoolCode,
        status: "published",
        $or: [{ expiresAt: null }, { expiresAt: { $gt: this.now() } }],
      })
      .sort({ _id: 1 })
      .limit(201)
      .toArray();
    if (rows.length > 200)
      fail(413, "Owner message inbox requires operator review.");
    const data = Buffer.from(
      JSON.stringify({
        schoolCode: school.schoolCode,
        installationId: license.installationId,
        nonce: p.nonce,
        issuedAt: this.now().toISOString(),
        messages: rows.map(view),
      }),
    ).toString("base64url");
    return {
      token: `BSM1.${data}.${sign(null, Buffer.from("BSM1." + data), this.config.LICENSE_PRIVATE_KEY).toString("base64url")}`,
    };
  }
  async sync(school) {
    if (
      this.config.LICENSE_MODE !== "verifier" ||
      !this.config.LICENSE_ACTIVATION_URL ||
      this.config.CLOUD_SYNC_MODE === "receiver"
    )
      return;
    const installed = await this.licenses.table("Installed").findOne({
      _id: `${this.config.LICENSE_INSTALLATION_ID}:${school.schoolCode}`,
      retired: { $ne: true },
    });
    if (!installed) return;
    const peer = this.config.OWNER_MESSAGE_PEERS?.find(
      (peer) =>
        peer.schoolCode === school.schoolCode &&
        peer.installationId === this.config.LICENSE_INSTALLATION_ID,
    );
    if (!peer) return;
    const nonce = randomBytes(32).toString("hex");
    const packet = {
      token: installed.token,
      nonce,
      issuedAt: this.now().toISOString(),
    };
    packet.signature = messageProof(peer, packet);
    const response = await this.send(
      this.config.LICENSE_ACTIVATION_URL,
      "/api/owner-messages/exchange",
      packet,
      { maxResponse: 4 * 1024 * 1024 },
    );
    if (
      typeof response?.token !== "string" ||
      response.token.length > 4 * 1024 * 1024 ||
      !/^BSM1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{86}$/.test(response.token)
    )
      fail(400, "Invalid owner message response.");
    const [, data, signature] = response.token.split(".");
    if (
      !verify(
        null,
        Buffer.from("BSM1." + data),
        this.config.LICENSE_PUBLIC_KEY,
        Buffer.from(signature, "base64url"),
      )
    )
      fail(403, "Invalid owner message signature.");
    const parsed = z
      .object({
        schoolCode: z.literal(school.schoolCode),
        installationId: z.literal(this.config.LICENSE_INSTALLATION_ID),
        nonce: z.literal(nonce),
        issuedAt: z.iso.datetime(),
        messages: z.array(message).max(200),
      })
      .strict()
      .parse(JSON.parse(Buffer.from(data, "base64url").toString("utf8")));
    const age = +this.now() - Date.parse(parsed.issuedAt);
    if (
      age > 300000 ||
      age < -30000 ||
      new Set(parsed.messages.map((m) => m._id)).size !== parsed.messages.length
    )
      fail(403, "Stale owner message response.");
    const transaction = await mongoose.startSession();
    try {
      await transaction.withTransaction(
        async () => {
          const ids = [];
          for (const row of parsed.messages) {
            const recipientIds = row.recipientIds.length
              ? (
                  await User.find({
                    _id: { $in: row.recipientIds },
                    schoolId: school._id,
                    role: "school_admin",
                    isActive: true,
                  })
                    .select("_id")
                    .session(transaction)
                ).map((u) => u._id)
              : [];
            if (row.recipientIds.length && !recipientIds.length) continue;
            const _id = new mongoose.Types.ObjectId(row._id);
            ids.push(_id);
            const actor = school.backupOwnerId || school.createdBy;
            await Announcement.replaceOne(
              { _id, schoolId: school._id, ownerReplica: true },
              {
                ...row,
                recipientIds,
                _id,
                schoolId: school._id,
                createdBy: actor,
                updatedBy: actor,
                privateOwner: true,
                ownerReplica: true,
                authorRole: "super_admin",
                recipientRoles: ["school_admin"],
                scope: "school",
                priority: "normal",
                staffId: null,
                sessionId: null,
                termId: null,
                classId: null,
                subjectId: null,
                arm: null,
                targetClassIds: [],
                createdAt: row.publishAt,
              },
              {
                session: transaction,
                upsert: true,
                runValidators: true,
                timestamps: false,
              },
            );
          }
          await Announcement.deleteMany({
            schoolId: school._id,
            privateOwner: true,
            ownerReplica: true,
            _id: { $nin: ids },
          }).session(transaction);
        },
        { writeConcern: { w: "majority", j: true } },
      );
    } finally {
      await transaction.endSession();
    }
  }
  refreshSoon(school) {
    if (this.stopped) return;
    const key = String(school._id);
    if (this.pending.has(key) || (this.next.get(key) || 0) > +this.now())
      return;
    this.next.set(key, +this.now() + 60000);
    const work = this.sync(school)
      .catch(() => {
        /* Offline/LAN reads never depend on issuer availability. */
      })
      .finally(() => this.pending.delete(key));
    this.pending.set(key, work);
  }
  stop() {
    this.stopped = true;
    return Promise.all([...this.pending.values()]);
  }
}
