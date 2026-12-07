import {
  createHash,
  createHmac,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { z } from "zod";
import { fail } from "./schoolConfiguration.js";
export const sameSecret = (a, b) => {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
export class EmailVerification {
  constructor({ collection, send, now = () => new Date(), secret }) {
    Object.assign(this, { collection, send, now, secret });
  }
  proof(value) {
    return this.secret
      ? createHmac("sha256", this.secret).update(value).digest("hex")
      : createHash("sha256").update(value).digest("hex");
  }
  async challenge(schoolCode, email, purpose, keyId, session) {
    const challengeId = randomUUID(),
      code = String(randomInt(100000, 1000000));
    const expiresAt = new Date(+this.now() + 600000);
    await this.collection("Challenges").insertOne(
      {
        _id: challengeId,
        schoolCode,
        email,
        purpose,
        keyId,
        codeHash: this.proof(challengeId + code),
        attempts: 0,
        expiresAt,
      },
      { session },
    );
    try {
      await this.send({
        to: email,
        code,
        challengeId,
        purpose,
        schoolCode,
        session,
      });
    } catch {
      if (!session)
        await this.collection("Challenges").deleteOne({ _id: challengeId });
      fail(
        503,
        "Verification email could not be queued. Check your connection and try again.",
      );
    }
    return { challengeId };
  }
  async consume(input, schoolCode, purpose, session) {
    const { challengeId, code } = z
      .object({ challengeId: z.uuid(), code: z.string().regex(/^\d{6}$/) })
      .strict()
      .parse(input);
    const row = await this.collection("Challenges").findOneAndUpdate(
      {
        _id: challengeId,
        schoolCode,
        purpose,
        attempts: { $lt: 5 },
        expiresAt: { $gt: this.now() },
        used: { $ne: true },
      },
      { $inc: { attempts: 1 } },
      { returnDocument: "after", session },
    );
    if (!row || !sameSecret(row.codeHash, this.proof(challengeId + code)))
      fail(403, "Verification code is invalid or expired.");
    const used = await this.collection("Challenges").updateOne(
      { _id: challengeId, used: { $ne: true } },
      { $set: { used: true } },
      { session },
    );
    if (!used.modifiedCount)
      fail(403, "Verification code has already been used.");
    return row;
  }
  async throttle(scope) {
    const slot = Math.floor(+this.now() / 600000);
    const row = await this.collection("Limits").findOneAndUpdate(
      { _id: `${scope}:${slot}` },
      {
        $inc: { count: 1 },
        $setOnInsert: { expiresAt: new Date((slot + 2) * 600000) },
      },
      { upsert: true, returnDocument: "after" },
    );
    if (row.count > 5)
      fail(429, "Too many verification requests. Try again later.");
  }
}
