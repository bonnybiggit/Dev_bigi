import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { schoolCodeInput } from "./licenseProtocol.js";
export function readOwnerMessageConfig(env = process.env) {
  const peers = z
    .array(
      z
        .object({
          schoolCode: schoolCodeInput,
          installationId: z.uuid(),
          key: z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
        })
        .strict(),
    )
    .max(100)
    .parse(JSON.parse(env.OWNER_MESSAGE_PEERS || "[]"));
  if (
    new Set(peers.map((p) => p.schoolCode)).size !== peers.length ||
    new Set(peers.map((p) => p.key)).size !== peers.length
  )
    throw Error("Owner message schools and pairing keys must be distinct.");
  return { OWNER_MESSAGE_PEERS: peers };
}
export const messageProof = (peer, packet) =>
  createHmac("sha256", Buffer.from(peer.key, "base64"))
    .update(
      JSON.stringify([
        "owner-message-exchange-v1",
        peer.schoolCode,
        peer.installationId,
        packet.nonce,
        packet.issuedAt,
        createHash("sha256").update(packet.token).digest("hex"),
      ]),
    )
    .digest("hex");
export function validMessageProof(peer, packet, now = new Date()) {
  if (!peer || !/^[a-f0-9]{64}$/.test(packet.signature || "")) return false;
  const age = +now - Date.parse(packet.issuedAt);
  return (
    Number.isFinite(age) &&
    age >= -30000 &&
    age <= 120000 &&
    timingSafeEqual(
      Buffer.from(packet.signature, "hex"),
      Buffer.from(messageProof(peer, packet), "hex"),
    )
  );
}
