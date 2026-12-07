const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { createPublicKey } = require("node:crypto");
const {
  readCustomerConfig,
  verifierEnvironment,
  publicKeyFingerprint,
} = require("../customer-config.cjs");
const { installationId } = require("../licensing.cjs");

test("release configuration pins the supplied live issuer public key without private configuration", () => {
  const config = readCustomerConfig();
  assert.equal(config.issuerUrl, "https://bigischool-issuer-1.onrender.com");
  assert.equal(config.frontendUrl, "https://bigischool-frontend.onrender.com");
  assert.equal(config.defaultPackageId, "standard");
  assert.equal(
    createPublicKey(config.licensePublicKey).asymmetricKeyType,
    "ed25519",
  );
  assert(
    config.licensePublicKey.includes(
      "MCowBQYDK2VwAyEAd8ucJRas5P7wHysw5GEz9dxvw4Y4TjHaUL3dyOYg35Q=",
    ),
  );
  assert.match(publicKeyFingerprint(config), /^[a-f0-9]{64}$/);
  assert.equal(verifierEnvironment(config).LICENSE_MODE, "verifier");
});
test("customer configuration rejects secret fields, private material and unsafe origins", () => {
  const config = readCustomerConfig();
  assert.throws(() =>
    readCustomerConfig({ ...config, LICENSE_PRIVATE_KEY: "secret" }),
  );
  assert.throws(() =>
    readCustomerConfig({
      ...config,
      licensePublicKey:
        "-----BEGIN PRIVATE KEY-----\nnot public\n-----END PRIVATE KEY-----",
    }),
  );
  for (const issuerUrl of [
    "http://issuer.example.test",
    "https://user:password@issuer.example.test",
    "https://issuer.example.test/api",
    "https://127.0.0.1",
    "https://issuer.local",
  ])
    assert.throws(() => readCustomerConfig({ ...config, issuerUrl }));
});
test("each fresh profile gets a unique stable installation identity; existing and corrupt identities are retained", async () => {
  const first = await fs.mkdtemp(
    path.join(os.tmpdir(), "bigischool-identity-one-"),
  );
  const second = await fs.mkdtemp(
    path.join(os.tmpdir(), "bigischool-identity-two-"),
  );
  const id = await installationId(first);
  assert.equal(await installationId(first), id);
  assert.notEqual(await installationId(second), id);
  const file = path.join(second, "license-installation.json");
  await fs.writeFile(file, '{"installationId":"corrupt-fixture"}');
  await assert.rejects(installationId(second), /not silently replace/);
  assert.equal(
    await fs.readFile(file, "utf8"),
    '{"installationId":"corrupt-fixture"}',
  );
});
