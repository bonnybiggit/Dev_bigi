const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const https = require("node:https");
const { X509Certificate, randomBytes } = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { ensureTls, exportRootCertificate } = require("../tls.cjs");
const { certificateMatches, probeClient } = require("../network.cjs");
test(
  "private installation CA issues a trusted IP server, persists, exports safely and fails closed",
  { skip: process.platform !== "win32", timeout: 240000 },
  async () => {
    const folder = path.resolve(
      __dirname,
      "../../.local",
      `pki-test-${Date.now()}`,
    );
    fs.mkdirSync(folder, { recursive: true });
    const installation = path.join(folder, "installation");
    fs.mkdirSync(installation);
    const password = randomBytes(48).toString("hex");
    // Retain a prior self-signed identity verbatim during migration.
    fs.mkdirSync(path.join(installation, "tls"));
    const legacy = path.join(installation, "tls", "127_0_0_1.cer");
    fs.writeFileSync(legacy, "retained legacy identity");
    const identity = await ensureTls(
      installation,
      "https://127.0.0.1:5443",
      password,
    );
    const root = new X509Certificate(fs.readFileSync(identity.rootCertificate));
    const leaf = new X509Certificate(fs.readFileSync(identity.certificate));
    assert(root.ca);
    assert(!leaf.ca);
    assert(root.verify(root.publicKey));
    assert(leaf.verify(root.publicKey));
    assert(leaf.checkIssued(root));
    assert(leaf.checkIP("127.0.0.1"));
    assert(leaf.keyUsage.includes("1.3.6.1.5.5.7.3.1"));
    assert(
      Date.parse(leaf.validTo) - Date.parse(leaf.validFrom) <= 366 * 86400000,
    );
    assert.equal(fs.readFileSync(legacy, "utf8"), "retained legacy identity");
    const repeat = await ensureTls(
      installation,
      "https://127.0.0.1:5443",
      password,
    );
    assert.equal(repeat.fingerprint, identity.fingerprint);
    assert.equal(repeat.rootFingerprint, identity.rootFingerprint);
    const moved = await ensureTls(
      installation,
      "https://10.0.0.2:5443",
      password,
      "10.0.0.2",
    );
    assert.equal(moved.rootFingerprint, identity.rootFingerprint);
    assert.notEqual(moved.fingerprint, identity.fingerprint);
    assert(
      new X509Certificate(fs.readFileSync(moved.certificate)).checkIP(
        "10.0.0.2",
      ),
    );
    const other = path.join(folder, "other-installation");
    fs.mkdirSync(other);
    const unique = await ensureTls(other, "https://127.0.0.1:5443", password);
    assert.notEqual(unique.rootFingerprint, identity.rootFingerprint);
    const exported = path.join(folder, "School-LAN-Root.cer");
    const result = exportRootCertificate(
      identity.rootCertificate,
      exported,
      identity.rootFingerprint,
    );
    assert.equal(result.fingerprint, identity.rootFingerprint);
    assert.deepEqual(fs.readFileSync(exported), root.raw);
    assert.throws(
      () =>
        exportRootCertificate(
          identity.rootCertificate,
          exported,
          identity.rootFingerprint,
        ),
      /EEXIST/,
    );
    assert.throws(
      () =>
        exportRootCertificate(
          identity.rootCertificate,
          path.join(folder, "wrong.cer"),
          "00".repeat(32),
        ),
      /fingerprint changed/,
    );
    const profileFile = path.join(folder, "School-LAN-Root.mobileconfig");
    exportRootCertificate(
      identity.rootCertificate,
      profileFile,
      identity.rootFingerprint,
    );
    const profile = fs.readFileSync(profileFile, "utf8");
    assert(profile.includes("com.apple.security.root"));
    const embedded = new X509Certificate(
      Buffer.from(
        profile.match(/<data>([A-Za-z0-9+/=]+)<\/data>/)[1],
        "base64",
      ),
    );
    assert.equal(embedded.fingerprint256, root.fingerprint256);
    assert.equal((profile.match(/<key>PayloadType<\/key>/g) || []).length, 2);
    assert(!profile.includes("PRIVATE KEY"));
    assert(!profile.includes(password));
    assert.throws(
      () =>
        exportRootCertificate(
          identity.rootCertificate,
          profileFile,
          identity.rootFingerprint,
        ),
      /EEXIST/,
    );
    const server = https.createServer(identity, (_req, res) =>
      res.end("trusted LAN"),
    );
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `https://127.0.0.1:${server.address().port}`;
    const get = (ca, extra = {}) =>
      new Promise((resolve, reject) => {
        const req = https.get(
          url,
          { ca, rejectUnauthorized: true, agent: false, ...extra },
          (res) => {
            res.resume();
            res.once("end", () => resolve(res.socket?.authorized ?? true));
          },
        );
        req.once("error", reject);
      });
    try {
      await get(root.toString());
      await assert.rejects(get(undefined));
      await assert.rejects(
        get(
          new X509Certificate(
            fs.readFileSync(unique.rootCertificate),
          ).toString(),
        ),
      );
      await assert.rejects(get(root.toString(), { servername: "wrong.local" }));
      await probeClient({
        mode: "client",
        serverUrl: url,
        fingerprint: identity.fingerprint,
      });
      await assert.rejects(
        probeClient({
          mode: "client",
          serverUrl: url,
          fingerprint: "00".repeat(32),
        }),
      );
      assert(certificateMatches(leaf.raw, "127.0.0.1", identity.fingerprint));
      assert(!certificateMatches(leaf.raw, "10.0.0.2", identity.fingerprint));
      assert(
        !certificateMatches(leaf.raw, "127.0.0.1", identity.rootFingerprint),
      );
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    const pfxPath = path.join(installation, "tls/pki-v1/root/private.pfx");
    const inspect = spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "$a=Get-Acl -LiteralPath $env:PKI_TEST_FILE; $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value; $allowed=@($sid,'S-1-5-18','S-1-5-32-544'); if(!$a.AreAccessRulesProtected){exit 2}; foreach($r in $a.Access){if($r.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -notin $allowed){exit 3}}",
      ],
      { env: { ...process.env, PKI_TEST_FILE: pfxPath }, windowsHide: true },
    );
    assert.equal(
      inspect.status,
      0,
      "Private key ACL must contain only user, SYSTEM and Administrators",
    );
    await assert.rejects(
      ensureTls(installation, "https://127.0.0.1:5443", "wrong-password"),
    );
    fs.renameSync(pfxPath, pfxPath + ".retained");
    await assert.rejects(
      ensureTls(installation, "https://127.0.0.1:5443", password),
    );
    assert(
      !fs.existsSync(pfxPath),
      "Missing private CA must not be regenerated",
    );
    fs.renameSync(pfxPath + ".retained", pfxPath);
    fs.writeFileSync(
      path.join(folder, "result.json"),
      JSON.stringify(
        {
          passed: true,
          chain: true,
          rootUnique: true,
          persistence: true,
          legacyRetained: true,
          strictHttps: true,
          wrongRootRejected: true,
          wrongNameRejected: true,
          pins: true,
          exportVerified: true,
          privateAcl: true,
          missingKeyFailsClosed: true,
        },
        null,
        2,
      ),
    );
  },
);
