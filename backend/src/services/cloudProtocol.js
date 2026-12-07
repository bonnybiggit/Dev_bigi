import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import https from "node:https";
import { z } from "zod";
import { fail } from "./schoolConfiguration.js";
export const MAX_SNAPSHOT = 8 * 1024 * 1024;
export const MAX_AGE = 5 * 60 * 1000;
const id = z.string().regex(/^[a-f0-9]{24}$/);
export const peerInput = z
  .object({
    schoolId: id,
    schoolCode: z
      .string()
      .regex(
        /^SCH-[A-F0-9]{8}-[A-F0-9]{4}-4[A-F0-9]{3}-[89AB][A-F0-9]{3}-[A-F0-9]{12}$/,
      ),
    sourceId: z.uuid(),
    key: z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
  })
  .strict();
export function cloudUrl(value) {
  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/" ||
    isIP(url.hostname) ||
    !url.hostname.includes(".") ||
    /\.(local|localhost|internal)$/i.test(url.hostname)
  )
    throw new Error(
      "Cloud synchronization requires a public HTTPS origin without credentials or a path.",
    );
  return url.origin;
}
export function readCloudConfig(env = process.env) {
  const mode = z
    .enum(["off", "source", "receiver"])
    .parse(env.CLOUD_SYNC_MODE || "off");
  if (mode === "off") return { CLOUD_SYNC_MODE: mode, CLOUD_SYNC_PEERS: [] };
  const peers = z
    .array(peerInput)
    .min(1)
    .max(100)
    .parse(JSON.parse(env.CLOUD_SYNC_PEERS || "[]"));
  if (
    new Set(peers.map((p) => p.schoolId)).size !== peers.length ||
    new Set(peers.map((p) => p.schoolCode)).size !== peers.length ||
    new Set(peers.map((p) => p.key)).size !== peers.length
  )
    throw new Error(
      "Cloud peers must have distinct school identities and keys.",
    );
  return {
    CLOUD_SYNC_MODE: mode,
    CLOUD_SYNC_PEERS: peers,
    ...(mode === "source"
      ? { CLOUD_SYNC_URL: cloudUrl(env.CLOUD_SYNC_URL) }
      : { SECURE_COOKIES: true }),
  };
}
const envelope = z
  .object({
    version: z.literal(1),
    schoolId: id,
    schoolCode: peerInput.shape.schoolCode,
    sourceId: z.uuid(),
    packetId: z.uuid(),
    base: z
      .number()
      .int()
      .min(0)
      .max(Number.MAX_SAFE_INTEGER - 1),
    revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    capturedAt: z.iso.datetime(),
    iv: z.string().regex(/^[a-f0-9]{24}$/),
    tag: z.string().regex(/^[a-f0-9]{32}$/),
    data: z
      .string()
      .min(1)
      .max(Math.ceil(MAX_SNAPSHOT / 3) * 4)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/),
  })
  .strict();
const aad = (p) =>
  Buffer.from(
    JSON.stringify([
      p.version,
      p.schoolId,
      p.schoolCode,
      p.sourceId,
      p.packetId,
      p.base,
      p.revision,
      p.capturedAt,
    ]),
  );
export const packetHash = (packet) =>
  createHash("sha256").update(JSON.stringify(packet)).digest("hex");
export function sealSnapshot(peer, base, data, now = new Date()) {
  const plain = Buffer.from(data);
  if (plain.length > MAX_SNAPSHOT)
    fail(
      413,
      "Cloud portal snapshot exceeds the 8 MiB limit; no partial synchronization was sent.",
    );
  const packet = {
    version: 1,
    schoolId: peer.schoolId,
    schoolCode: peer.schoolCode,
    sourceId: peer.sourceId,
    packetId: randomUUID(),
    base,
    revision: base + 1,
    capturedAt: now.toISOString(),
  };
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", Buffer.from(peer.key, "base64"), iv);
  cipher.setAAD(aad(packet));
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  return {
    ...packet,
    iv: iv.toString("hex"),
    tag: cipher.getAuthTag().toString("hex"),
    data: encrypted.toString("base64"),
  };
}
export function openSnapshot(config, input) {
  const packet = envelope.parse(input);
  const peer = config.CLOUD_SYNC_PEERS?.find(
    (p) =>
      p.schoolId === packet.schoolId &&
      p.schoolCode === packet.schoolCode &&
      p.sourceId === packet.sourceId,
  );
  if (!peer) fail(403, "Cloud pairing is not authorized.");
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      Buffer.from(peer.key, "base64"),
      Buffer.from(packet.iv, "hex"),
    );
    decipher.setAAD(aad(packet));
    decipher.setAuthTag(Buffer.from(packet.tag, "hex"));
    const data = Buffer.concat([
      decipher.update(Buffer.from(packet.data, "base64")),
      decipher.final(),
    ]);
    if (data.length > MAX_SNAPSHOT) fail(413, "Cloud snapshot is too large.");
    return { packet, data: data.toString("utf8"), peer };
  } catch {
    fail(403, "Cloud packet authentication failed.");
  }
}
export function publicIPv4(address) {
  if (isIP(address) !== 4) return false;
  const [a, b, c] = address.split(".").map(Number);
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113)
  );
}
export async function sendPacket(origin, packet, resolve = lookup) {
  return cloudJson(origin, "/api/cloud-sync/receive", packet, { resolve });
}
export async function cloudJson(
  origin,
  route,
  packet,
  { resolve = lookup, authorization, idempotencyKey, maxResponse = 4096 } = {},
) {
  if (
    idempotencyKey !== undefined &&
    (typeof idempotencyKey !== "string" ||
      !/^[A-Za-z0-9/_-]{1,256}$/.test(idempotencyKey))
  )
    throw new Error("Invalid idempotency key.");
  const url = new URL(cloudUrl(origin));
  if (!/^\/[A-Za-z0-9/_-]+$/.test(route) || route.startsWith("//"))
    throw new Error("Invalid cloud API path.");
  let dnsTimer;
  const addresses = await Promise.race([
    resolve(url.hostname, { all: true, family: 4 }),
    new Promise((_accept, reject) => {
      dnsTimer = setTimeout(
        () => reject(new Error("Cloud DNS resolution timed out.")),
        5000,
      );
    }),
  ]).finally(() => clearTimeout(dnsTimer));
  if (!addresses.length || addresses.some((a) => !publicIPv4(a.address)))
    fail(400, "Cloud hostname must resolve only to public IPv4 addresses.");
  // Pin this request to the validated DNS answer. TLS still checks the hostname.
  return new Promise((accept, reject) => {
    const body = JSON.stringify(packet);
    const req = https.request(
      url.origin + route,
      {
        method: "POST",
        agent: false,
        family: 4,
        servername: url.hostname,
        rejectUnauthorized: true,
        lookup: (_host, options, callback) =>
          callback(
            null,
            ...(options.all
              ? [[{ address: addresses[0].address, family: 4 }]]
              : [addresses[0].address, 4]),
          ),
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
          ...(authorization ? { Authorization: authorization } : {}),
          ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
        },
      },
      (res) => {
        let text = "";
        res.on("data", (chunk) => {
          text += chunk;
          if (text.length > maxResponse)
            req.destroy(new Error("Invalid cloud acknowledgement."));
        });
        res.on("end", () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            const e = new Error("Cloud synchronization was not accepted.");
            e.status = res.statusCode;
            // Keep only provider-defined machine codes, never messages or bodies.
            try {
              const parsed = JSON.parse(text);
              // Forward only a fixed registration error code, never an arbitrary
              // upstream message/body. Support the previous issuer response too.
              if (
                res.statusCode === 409 &&
                /^\/api\/registration(?:\/(?:challenge|verify|complete|status))?\/?$/.test(
                  route,
                ) &&
                (parsed.code === "REGISTRATION_EMAIL_IN_USE" ||
                  parsed.message ===
                    "An account already uses this email. Sign in instead.")
              )
                e.registrationCode = "REGISTRATION_EMAIL_IN_USE";
              const code = parsed.code || parsed.name;
              if (
                [
                  "validation_error",
                  "missing_api_key",
                  "invalid_api_Key",
                  "restricted_api_key",
                  "rate_limit_exceeded",
                  "daily_quota_exceeded",
                  "monthly_quota_exceeded",
                  "application_error",
                  "EMAIL_PROVIDER_REJECTED",
                ].includes(code)
              )
                e.providerCode = code;
            } catch {
              /* A non-JSON provider error carries only its HTTP status. */
            }
            reject(e);
            return;
          }
          try {
            accept(JSON.parse(text));
          } catch {
            reject(new Error("Invalid cloud acknowledgement."));
          }
        });
        res.on("error", reject);
      },
    );
    const timer = setTimeout(
      () => req.destroy(new Error("Cloud request timed out.")),
      30000,
    );
    req.once("close", () => clearTimeout(timer));
    req.once("error", reject);
    req.end(body);
  });
}
