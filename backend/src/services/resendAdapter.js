import { createHash, randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { z } from "zod";
import { cloudJson } from "./cloudProtocol.js";
import { fail } from "./schoolConfiguration.js";
import brand from "../../../branding/brand.json" with { type: "json" };
const durable = { writeConcern: { w: "majority" } };

const headerText = (max) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !/[\r\n\0]/.test(value));
const sender = headerText(320).refine((value) => {
  const match = value.match(/^(?:[^<>,]+<([^<>]+)>|([^<>,]+))$/);
  return Boolean(match && z.email().safeParse(match[1] || match[2]).success);
}, "EMAIL_FROM must be one sender email, optionally with a display name.");

export function readEmailAdapterConfig(env = process.env) {
  return z
    .object({
      NODE_ENV: z
        .enum(["production", "development", "test"])
        .default("production"),
      PORT: z.coerce.number().int().min(1).max(65535).default(10000),
      MONGODB_URI: z.string().min(1),
      EMAIL_ADAPTER_TOKEN: z
        .string()
        .min(32)
        .max(512)
        .regex(/^[A-Za-z0-9_+/.=-]+$/),
      RESEND_API_KEY: z
        .string()
        .min(16)
        .max(512)
        .regex(/^[A-Za-z0-9_-]+$/),
      EMAIL_FROM: sender,
    })
    .parse(env);
}

export const adapterMessageInput = z
  .object({
    requestId: z.uuid(),
    to: z
      .email()
      .max(254)
      .transform((value) => value.toLowerCase()),
    subject: headerText(300),
    text: z.string().min(1).max(32000),
    html: z.string().min(1).max(64000).optional(),
    // Branding is provided by the existing email service. It cannot override From.
    fromName: z.literal(brand.companyName).optional(),
  })
  .strict();

export class ResendAdapter {
  constructor(config, { db, send = cloudJson, now = () => new Date() } = {}) {
    Object.assign(this, { config, database: db, send, now });
  }
  get receipts() {
    return (this.database || mongoose.connection.db).collection(
      "_resendDeliveryReceipts",
    );
  }
  async deliver(input) {
    const message = adapterMessageInput.parse(input);
    const payload = {
      from: this.config.EMAIL_FROM,
      to: [message.to],
      subject: message.subject,
      text: message.text,
      ...(message.html ? { html: message.html } : {}),
    };
    const fingerprint = createHash("sha256")
      .update(JSON.stringify(payload))
      .digest("hex");
    const now = this.now(),
      id = message.requestId;
    // _id is unique across instances. Keep receipts permanently: removing them
    // could cause a successful old request to be sent again after provider expiry.
    try {
      await this.receipts.insertOne(
        {
          _id: id,
          fingerprint,
          state: "pending",
          firstAttemptAt: now,
        },
        durable,
      );
    } catch (error) {
      if (error.code !== 11000) throw error;
    }
    const receipt = await this.receipts.findOne({ _id: id });
    if (!receipt || receipt.fingerprint !== fingerprint)
      fail(409, "Request ID already belongs to a different email.");
    if (receipt.state === "sent") return { id: receipt.providerId };
    // Resend retains keys for 24h. Leave a safety margin and fail closed for
    // ambiguous older attempts; never silently create a new key for a retry.
    if (+now - +receipt.firstAttemptAt >= 23 * 60 * 60 * 1000)
      fail(
        409,
        "Delivery requires operator review before retrying.",
        "DELIVERY_REVIEW_REQUIRED",
      );
    const leaseId = randomUUID();
    const claimed = await this.receipts.findOneAndUpdate(
      {
        _id: id,
        fingerprint,
        state: { $in: ["pending", "processing"] },
        $or: [
          { leaseUntil: { $exists: false } },
          { leaseUntil: { $lte: now } },
        ],
      },
      {
        $set: {
          state: "processing",
          leaseId,
          leaseUntil: new Date(+now + 90000),
        },
      },
      { returnDocument: "after", ...durable },
    );
    if (!claimed)
      fail(503, "Email delivery is in progress. Retry the same request ID.");
    const owned = { _id: id, state: "processing", leaseId };
    try {
      const response = await this.send(
        "https://api.resend.com",
        "/emails",
        payload,
        {
          authorization: `Bearer ${this.config.RESEND_API_KEY}`,
          idempotencyKey: `bigischool-email/${id}`,
          maxResponse: 4096,
        },
      );
      const providerId = z.uuid().parse(response?.id);
      const saved = await this.receipts.updateOne(
        owned,
        {
          $set: { state: "sent", providerId, sentAt: this.now() },
          $unset: {
            leaseId: "",
            leaseUntil: "",
            lastProviderStatus: "",
            lastProviderCode: "",
          },
        },
        durable,
      );
      if (!saved.modifiedCount) {
        const latest = await this.receipts.findOne({ _id: id, state: "sent" });
        if (latest?.providerId === providerId) return { id: providerId };
        throw new Error("Delivery receipt could not be confirmed.");
      }
      return { id: providerId };
    } catch (error) {
      // A timeout can mean the provider accepted the email. Retain the original
      // fingerprint, key and first-attempt time through every retry and restart.
      try {
        await this.receipts.updateOne(
          owned,
          {
            $set: {
              state: "pending",
              lastProviderStatus: Number.isInteger(error.status)
                ? error.status
                : null,
              lastProviderCode: error.providerCode || "delivery_unconfirmed",
            },
            $unset: { leaseId: "", leaseUntil: "" },
          },
          durable,
        );
      } catch {
        /* Leave the lease intact on storage failure. */
      }
      fail(
        503,
        "Email delivery could not be confirmed. Retry the same request ID.",
        "EMAIL_PROVIDER_REJECTED",
      );
    }
  }
}
