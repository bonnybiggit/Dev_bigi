const { test } = require("node:test");
const assert = require("node:assert/strict");
const { childEnvironment } = require("../environment.cjs");
const { readCustomerConfig } = require("../customer-config.cjs");

test("fresh customer backend automatically receives only public verifier settings", () => {
  const publicConfig = readCustomerConfig();
  assert.deepEqual(childEnvironment({}), {
    LICENSE_MODE: "verifier",
    LICENSE_PUBLIC_KEY: publicConfig.licensePublicKey,
    LICENSE_ACTIVATION_URL: "https://bigischool-issuer-1.onrender.com",
  });
});
test("host credentials and licensing overrides never enter the customer runtime", () => {
  const env = childEnvironment({
    PATH: "system path",
    LICENSE_MODE: "issuer",
    LICENSE_PRIVATE_KEY: "must not inherit",
    LICENSE_OWNER_ID: "must not inherit",
    LICENSE_PUBLIC_KEY: "host key",
    LICENSE_INSTALLATION_ID: "shared-host-id",
    LICENSE_ACTIVATION_URL: "https://other.example.test",
    MONGODB_URI: "must not inherit",
    JWT_SECRET: "must not inherit",
    EMAIL_ADAPTER_TOKEN: "must not inherit",
    REGISTRATION_OTP_SECRET: "must not inherit",
    RESEND_API_KEY: "must not inherit",
    AWS_SECRET_ACCESS_KEY: "must not inherit",
    SELF_REGISTRATION_ENABLED: "true",
    EMAIL_NOTIFICATIONS_ENABLED: "true",
  });
  assert.equal(env.PATH, "system path");
  assert.equal(env.LICENSE_MODE, "verifier");
  assert.equal(
    env.LICENSE_ACTIVATION_URL,
    "https://bigischool-issuer-1.onrender.com",
  );
  assert.equal(env.LICENSE_PUBLIC_KEY, readCustomerConfig().licensePublicKey);
  assert(!Object.values(env).includes("must not inherit"));
  assert.equal(env.LICENSE_INSTALLATION_ID, undefined);
  assert.equal(env.LICENSE_OWNER_ID, undefined);
  assert.equal(env.LICENSE_PRIVATE_KEY, undefined);
});
test("existing explicit school cloud pairing configuration remains available", () => {
  const settings = {
    CLOUD_BACKUP_MODE: "source",
    CLOUD_BACKUP_URL: "https://vault.example.test",
    CLOUD_BACKUP_PEERS: "[]",
    CLOUD_SYNC_MODE: "off",
  };
  const env = childEnvironment(settings);
  for (const [key, value] of Object.entries(settings))
    assert.equal(env[key], value);
});
