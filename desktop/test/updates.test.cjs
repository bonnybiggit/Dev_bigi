const { test } = require("node:test");
const assert = require("node:assert/strict");
const { generateKeyPairSync, sign, createHash } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { Readable } = require("node:stream");
const {
  readUpdateConfig,
  verifyManifest,
  newer,
  checkUpdate,
  downloadUpdate,
  response,
  authenticode,
} = require("../updates.cjs");

test("future packaging includes the update verifier and public configuration without enabling automatic installation", async () => {
  const build = await fs.readFile(path.join(__dirname, "../build.cjs"), "utf8");
  assert.match(build, /"updates\.cjs"/);
  assert.match(build, /"update-config\.json"/);
  const main = await fs.readFile(path.join(__dirname, "../main.cjs"), "utf8");
  assert.match(main, /Check for secure updates/);
  assert.match(main, /updates\.downloadUpdate/);
  const source = await fs.readFile(
    path.join(__dirname, "../updates.cjs"),
    "utf8",
  );
  assert.match(source, /Get-AuthenticodeSignature/);
  assert.match(source, /COPYFILE_EXCL/);
  assert.doesNotMatch(source, /shell\.openPath|spawn\(|exec\(/);
});

test(
  "Windows publisher verification rejects an unsigned synthetic file without executing it",
  { skip: process.platform !== "win32" },
  async () => {
    const dir = await fs.mkdtemp(
      path.join(os.tmpdir(), "bigi-update-publisher-"),
    );
    try {
      const file = path.join(dir, "unsigned-fixture.exe");
      await fs.writeFile(file, "Synthetic unsigned fixture, never executable");
      await assert.rejects(
        authenticode(file, "ab".repeat(32)),
        /publisher signature is invalid/,
      );
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  },
);
const keys = generateKeyPairSync("ed25519");
const publicKey = keys.publicKey.export({ type: "spki", format: "pem" });
const bytes = Buffer.from(
  "Isolated synthetic installer fixture - never executable",
);
const configuration = {
  manifestUrl: "https://updates.example.test/stable.json",
  publicKey,
  certificateSha256: "ab".repeat(32),
};
const payload = (changes = {}) => ({
  version: "0.4.0",
  channel: "stable",
  platform: "win32",
  arch: "x64",
  url: "https://updates.example.test/BigiSchool-0.4.0.exe",
  size: bytes.length,
  sha256: createHash("sha256").update(bytes).digest("hex"),
  publishedAt: new Date(Date.now() - 60000).toISOString(),
  expiresAt: new Date(Date.now() + 86400000).toISOString(),
  ...changes,
});
const token = (value, privateKey = keys.privateKey) => {
  const encoded = Buffer.from(JSON.stringify(value)).toString("base64url");
  return `BSU1.${encoded}.${sign(null, Buffer.from("BSU1." + encoded), privateKey).toString("base64url")}`;
};

test("updates default off; only pinned public Ed25519, HTTPS and publisher certificate settings are accepted", async () => {
  assert.equal(await readUpdateConfig(), null);
  assert.ok(await readUpdateConfig(configuration));
  for (const change of [
    { manifestUrl: "http://updates.example.test/a" },
    { manifestUrl: "https://127.0.0.1/a" },
    { certificateSha256: "" },
    { publicKey: keys.privateKey.export({ type: "pkcs8", format: "pem" }) },
    { secret: "must never ship" },
  ])
    await assert.rejects(readUpdateConfig({ ...configuration, ...change }));
  assert.equal(newer("1.0.0", "0.99.9"), true);
  assert.equal(newer("0.3.2", "0.3.2"), false);
  assert.throws(() => newer("0.4.0-beta", "0.3.2"));
});
test("signed manifests reject tampering, wrong keys, stale releases, downgrades, foreign hosts and oversized installers", async () => {
  const config = await readUpdateConfig(configuration);
  const next = payload();
  assert.equal(
    (await verifyManifest(token(next), config, "0.3.2")).version,
    "0.4.0",
  );
  const changed = token(next).split(".");
  changed[1] = Buffer.from(
    JSON.stringify({ ...next, version: "9.9.9" }),
  ).toString("base64url");
  await assert.rejects(
    verifyManifest(changed.join("."), config, "0.3.2"),
    /signature/,
  );
  await assert.rejects(
    verifyManifest(
      token(next, generateKeyPairSync("ed25519").privateKey),
      config,
      "0.3.2",
    ),
    /signature/,
  );
  for (const change of [
    { version: "0.3.2" },
    { version: "0.2.0" },
    { platform: "linux" },
    { arch: "arm64" },
    { url: "https://other.example.test/file.exe" },
    { url: "https://updates.example.test/file.msi" },
    { url: "https://updates.example.test/file.exe?secret=1" },
    { size: 1024 ** 3 + 1 },
    { expiresAt: new Date(Date.now() - 1).toISOString() },
    { publishedAt: new Date(Date.now() + 60000).toISOString() },
    { secret: "unexpected" },
  ])
    await assert.rejects(
      verifyManifest(token(payload(change)), config, "0.3.2"),
    );
});
test("update transport rejects private DNS before connecting and never follows redirects", async () => {
  let called = false;
  await assert.rejects(
    response(configuration.manifestUrl, {
      resolve: async () => [{ address: "127.0.0.1", family: 4 }],
      request: () => {
        called = true;
      },
    }),
    /public addresses/,
  );
  assert.equal(called, false);
  const { EventEmitter } = require("node:events");
  await assert.rejects(
    response(configuration.manifestUrl, {
      resolve: async () => [{ address: "93.184.216.34", family: 4 }],
      request: (_url, options, callback) => {
        assert.equal(options.rejectUnauthorized, true);
        assert.equal(options.servername, "updates.example.test");
        options.lookup("updates.example.test", {}, (_err, address) =>
          assert.equal(address, "93.184.216.34"),
        );
        const req = new EventEmitter();
        req.destroy = () => {};
        queueMicrotask(() => {
          callback({ statusCode: 302, resume() {} });
          req.emit("close");
        });
        return req;
      },
    }),
    /redirects are disabled/,
  );
});
test("download requires signed bytes and publisher verification, preserves existing files and cleans partial failures", async () => {
  const config = await readUpdateConfig(configuration),
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "bigi-update-test-"));
  try {
    const file = path.join(dir, "BigiSchool-0.4.0.exe"),
      signed = token(payload());
    const envelope = await checkUpdate(config, "0.3.2", {
      get: async () => Readable.from([JSON.stringify({ token: signed })]),
    });
    assert.equal(envelope, signed);
    let verified = 0;
    const verifyPublisher = async (partial, certificate) => {
      assert.deepEqual(await fs.readFile(partial), bytes);
      assert.equal(certificate, configuration.certificateSha256);
      verified++;
    };
    await downloadUpdate(signed, config, "0.3.2", file, {
      get: async () => Readable.from([bytes]),
      verifyPublisher,
    });
    assert.equal(verified, 1);
    assert.deepEqual(await fs.readFile(file), bytes);
    await assert.rejects(
      downloadUpdate(signed, config, "0.3.2", file, {
        get: async () => Readable.from([bytes]),
        verifyPublisher,
      }),
      (e) => e.code === "EEXIST",
    );
    for (const [name, content, publisher] of [
      ["corrupt", Buffer.alloc(bytes.length, 1), verifyPublisher],
      ["oversized", Buffer.concat([bytes, bytes]), verifyPublisher],
      ["truncated", bytes.subarray(1), verifyPublisher],
      [
        "untrusted",
        bytes,
        async () => {
          throw Error("Untrusted publisher");
        },
      ],
    ]) {
      const failed = path.join(dir, name + ".exe");
      await assert.rejects(
        downloadUpdate(signed, config, "0.3.2", failed, {
          get: async () => Readable.from([content]),
          verifyPublisher: publisher,
        }),
      );
      await assert.rejects(fs.access(failed));
    }
    assert.deepEqual(await fs.readdir(dir), ["BigiSchool-0.4.0.exe"]);
    await assert.rejects(
      checkUpdate(config, "0.3.2", {
        get: async () => Readable.from(["x".repeat(32001)]),
      }),
      /size limit/,
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
