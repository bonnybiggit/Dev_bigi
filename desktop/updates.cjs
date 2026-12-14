const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const https = require("node:https");
const { lookup } = require("node:dns/promises");
const {
  createPublicKey,
  verify,
  createHash,
  randomUUID,
} = require("node:crypto");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const run = promisify(execFile);

function versionParts(value) {
  if (!/^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/.test(value))
    throw Error("Invalid stable software version.");
  return value.split(".").map(Number);
}
function newer(next, current) {
  const a = versionParts(next),
    b = versionParts(current);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}
async function publicUrl(value) {
  const { cloudUrl } = await import("../backend/src/services/cloudProtocol.js");
  const url = new URL(value);
  cloudUrl(url.origin);
  if (
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    /%|\\/.test(url.pathname) ||
    url.pathname.split("/").some((p) => p === "." || p === "..")
  )
    throw Error("Invalid software update URL.");
  return url;
}
async function readUpdateConfig(value = require("./update-config.json")) {
  if (
    Object.keys(value).sort().join() !==
    ["certificateSha256", "manifestUrl", "publicKey"].sort().join()
  )
    throw Error("Invalid public update configuration.");
  if (!value.manifestUrl && !value.publicKey && !value.certificateSha256)
    return null;
  const url = await publicUrl(value.manifestUrl);
  if (!/^[a-f0-9]{64}$/.test(value.certificateSha256))
    throw Error("Pin the update publisher certificate SHA-256.");
  if (
    typeof value.publicKey !== "string" ||
    !value.publicKey.startsWith("-----BEGIN PUBLIC KEY-----")
  )
    throw Error("Updates require a public verification key only.");
  const key = createPublicKey(value.publicKey);
  if (key.asymmetricKeyType !== "ed25519")
    throw Error("Updates require Ed25519 signatures.");
  return { ...value, manifestUrl: url.href, publicKey: key };
}
async function verifyManifest(token, config, currentVersion, now = new Date()) {
  if (
    typeof token !== "string" ||
    token.length > 32000 ||
    !/^BSU1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{86}$/.test(token)
  )
    throw Error("Invalid signed update manifest.");
  const [, encoded, signature] = token.split(".");
  if (
    !verify(
      null,
      Buffer.from("BSU1." + encoded),
      config.publicKey,
      Buffer.from(signature, "base64url"),
    )
  )
    throw Error("Software update signature is invalid.");
  const data = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  if (
    Object.keys(data).sort().join() !==
      [
        "version",
        "channel",
        "platform",
        "arch",
        "url",
        "size",
        "sha256",
        "publishedAt",
        "expiresAt",
      ]
        .sort()
        .join() ||
    data.channel !== "stable" ||
    data.platform !== "win32" ||
    data.arch !== "x64" ||
    !Number.isSafeInteger(data.size) ||
    data.size < 1 ||
    data.size > 1024 ** 3 ||
    !/^[a-f0-9]{64}$/.test(data.sha256)
  )
    throw Error("Invalid software update metadata.");
  const start = Date.parse(data.publishedAt),
    end = Date.parse(data.expiresAt);
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start > +now + 30000 ||
    end <= +now ||
    end <= start ||
    end - start > 30 * 86400000
  )
    throw Error("Software update manifest is expired or has invalid dates.");
  const url = await publicUrl(data.url),
    feed = await publicUrl(config.manifestUrl);
  if (url.origin !== feed.origin || !url.pathname.endsWith(".exe"))
    throw Error("Software update must use the trusted feed origin.");
  if (!newer(data.version, currentVersion))
    throw Error("No newer software version is available.");
  return data;
}
async function response(url, { resolve = lookup, request = https.get } = {}) {
  url = await publicUrl(String(url));
  const { publicIPv4 } =
    await import("../backend/src/services/cloudProtocol.js");
  let timeout;
  const addresses = await Promise.race([
    resolve(url.hostname, { family: 4, all: true }),
    new Promise((_, reject) => {
      timeout = setTimeout(() => reject(Error("Update DNS timed out.")), 5000);
    }),
  ]).finally(() => clearTimeout(timeout));
  if (!addresses.length || addresses.some((row) => !publicIPv4(row.address)))
    throw Error("Update host must resolve to public addresses only.");
  return new Promise((accept, reject) => {
    const req = request(
      url,
      {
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
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          reject(Error("Update request was rejected; redirects are disabled."));
          return;
        }
        accept(res);
      },
    );
    const timer = setTimeout(
      () => req.destroy(Error("Update request timed out.")),
      120000,
    );
    req.once("close", () => clearTimeout(timer));
    req.once("error", reject);
  });
}
async function checkUpdate(
  config,
  currentVersion,
  { get = response, now = new Date() } = {},
) {
  const res = await get(config.manifestUrl);
  let data = Buffer.alloc(0);
  try {
    for await (const chunk of res) {
      data = Buffer.concat([data, Buffer.from(chunk)]);
      if (data.length > 32000)
        throw Error("Update manifest exceeds the size limit.");
    }
    const envelope = JSON.parse(data.toString("utf8"));
    if (Object.keys(envelope).join() !== "token")
      throw Error("Invalid update manifest response.");
    await verifyManifest(envelope.token, config, currentVersion, now);
    return envelope.token;
  } finally {
    res.destroy();
  }
}
async function authenticode(file, certificateSha256) {
  if (process.platform !== "win32")
    throw Error("Software update publisher verification requires Windows.");
  const powershell = path.join(
    process.env.SystemRoot || "C:\\Windows",
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
  const { stdout } = await run(
    powershell,
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "$ErrorActionPreference='Stop'; $s=Get-AuthenticodeSignature -LiteralPath $env:BIGI_UPDATE_FILE; $hash=''; if ($s.SignerCertificate) { $hash=([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($s.SignerCertificate.RawData))).Replace('-','').ToLowerInvariant() }; @{status=[string]$s.Status;certificateSha256=$hash}|ConvertTo-Json -Compress",
    ],
    {
      windowsHide: true,
      timeout: 30000,
      maxBuffer: 8192,
      encoding: "utf8",
      env: { ...process.env, BIGI_UPDATE_FILE: file },
    },
  );
  const signed = JSON.parse(stdout.replace(/^\uFEFF/, "").trim());
  if (
    signed.status !== "Valid" ||
    signed.certificateSha256 !== certificateSha256
  )
    throw Error("Software update publisher signature is invalid or untrusted.");
}
async function downloadUpdate(
  token,
  config,
  currentVersion,
  destination,
  { get = response, verifyPublisher = authenticode, now = new Date() } = {},
) {
  const metadata = await verifyManifest(token, config, currentVersion, now);
  if (
    !path.isAbsolute(destination) ||
    path.extname(destination).toLowerCase() !== ".exe"
  )
    throw Error("Choose a new installer .exe file.");
  const partial = destination + "." + randomUUID() + ".partial.exe";
  let size = 0;
  const hash = createHash("sha256");
  try {
    const res = await get(metadata.url);
    await pipeline(
      res,
      new Transform({
        transform(chunk, _encoding, callback) {
          size += chunk.length;
          if (size > metadata.size)
            return callback(Error("Update file exceeds the signed size."));
          hash.update(chunk);
          callback(null, chunk);
        },
      }),
      fs.createWriteStream(partial, { flags: "wx", mode: 0o600 }),
    );
    if (size !== metadata.size || hash.digest("hex") !== metadata.sha256)
      throw Error(
        "Software update checksum or size does not match its signed manifest.",
      );
    await verifyPublisher(partial, config.certificateSha256);
    await verifyManifest(
      token,
      config,
      currentVersion,
      new Date(Math.max(+now, Date.now())),
    );
    await fsp.copyFile(partial, destination, fs.constants.COPYFILE_EXCL);
    return metadata;
  } finally {
    await fsp.rm(partial, { force: true });
  }
}
module.exports = {
  readUpdateConfig,
  verifyManifest,
  newer,
  checkUpdate,
  downloadUpdate,
  response,
  authenticode,
};
