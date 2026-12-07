const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const asar = require("@electron/asar");
const {
  readCustomerConfig,
  publicKeyFingerprint,
} = require("./customer-config.cjs");
const root = path.resolve(__dirname, "..");
const manifest = JSON.parse(
  fs.readFileSync(path.join(root, ".local", "desktop-build-manifest.json")),
);
const archive = path.join(
  manifest.output,
  "win-unpacked",
  "resources",
  "app.asar",
);
const extract = (name) => asar.extractFile(archive, path.normalize(name));
const entries = asar
  .listPackage(archive)
  .map((name) => name.replaceAll("\\", "/").replace(/^\//, ""));
const privateFiles = entries.filter((name) =>
  /(^|\/)(\.env[^/]*|\.git|\.local|\.aws|\.codex|\.agents)(\/|$)|\.(schoolbackup|schooltenant|pem|pfx|key)$|\/mongod\.log$/.test(
    name,
  ),
);
assert.equal(
  privateFiles.length,
  0,
  "Private artifact detected in packaged application",
);
for (const name of [
  "backend/src/services/seedSuperAdmin.js",
  "backend/src/emailAdapterServer.js",
  "backend/src/services/resendAdapter.js",
])
  assert(
    !entries.includes(name),
    "An owner-only service entered the customer package",
  );
const required = [
  "desktop/main.cjs",
  "desktop/boot.js",
  "desktop/boot.html",
  "desktop/customer-config.cjs",
  "desktop/customer-config.json",
  "desktop/environment.cjs",
  "desktop/licensing.cjs",
  "desktop/runtime.cjs",
  "desktop/setup.cjs",
  "backend/src/routes/registrationCustomer.js",
  "backend/src/services/emailVerification.js",
  "backend/src/services/emailOutbox.js",
  "backend/src/services/cloudProtocol.js",
  "frontend/dist/index.html",
];
for (const name of required) {
  assert(entries.includes(name), "Required customer file missing: " + name);
  assert.deepEqual(
    extract(name),
    fs.readFileSync(path.join(manifest.stage, name)),
    "Packaged source differs: " + name,
  );
  assert.deepEqual(
    extract(name),
    fs.readFileSync(path.join(root, name)),
    "Current source differs from packaged payload: " + name,
  );
}
const customer = readCustomerConfig(
  JSON.parse(extract("desktop/customer-config.json")),
);
assert.deepEqual(customer, readCustomerConfig());
const packaged = JSON.parse(extract("package.json"));
assert.equal(packaged.version, require("./package.json").version);
// Inspect application text, not credential names in generic dependencies.
for (const name of entries.filter(
  (name) =>
    /^(desktop|backend|frontend|branding|shared)\//.test(name) &&
    /\.(?:js|cjs|json|html)$/.test(name),
)) {
  const contents = extract(name).toString("utf8");
  assert(
    !/-----BEGIN (?:ENCRYPTED |RSA |EC )?PRIVATE KEY-----/.test(contents),
    "Private signing material detected",
  );
  assert(
    !/mongodb\+srv:\/\/[^\s'"<>]+/.test(contents),
    "Atlas connection material detected",
  );
  assert(
    !/\b(?:re_[A-Za-z0-9_-]{20,}|AKIA[A-Z0-9]{16})\b/.test(contents),
    "API credential material detected",
  );
}
const candidateOnly = process.argv.includes("--candidate");
const installer = candidateOnly
  ? path.join(manifest.output, "BigiSchool.exe")
  : path.join(root, "release", "BigiSchool.exe");
const hash = (file) =>
  createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const sha256 = hash(installer);
assert.equal(
  manifest.installerScriptSha256,
  hash(path.join(__dirname, "installer", "preserve-data.nsh")),
  "Installer safeguard source changed during packaging",
);
assert.equal(sha256, hash(path.join(manifest.output, "BigiSchool.exe")));
if (!candidateOnly)
  assert.equal(
    sha256,
    fs.readFileSync(installer + ".sha256", "utf8").split(/\s+/)[0],
  );
const evidence = {
  verifiedAt: new Date().toISOString(),
  candidateOnly,
  version: packaged.version,
  installer,
  bytes: fs.statSync(installer).size,
  sha256,
  asarSha256: hash(archive),
  archiveEntries: entries.length,
  packagedCustomerFilesMatch: true,
  installerScriptSha256: manifest.installerScriptSha256,
  privateArtifacts: [],
  issuerUrl: customer.issuerUrl,
  frontendUrl: customer.frontendUrl,
  defaultPackageId: customer.defaultPackageId,
  publicKeySha256: publicKeyFingerprint(customer),
  installationIdentity:
    "Unique per profile; persisted in license-installation.json; existing identities retained",
  hostInstallerExecuted: false,
  hostApplicationLaunched: false,
};
fs.writeFileSync(
  candidateOnly
    ? path.join(manifest.output, "candidate-verification.json")
    : path.join(
        root,
        "release",
        `customer-verification-${packaged.version}.json`,
      ),
  JSON.stringify(evidence, null, 2),
);
console.log(JSON.stringify(evidence, null, 2));
