const { test } = require("node:test");
const assert = require("node:assert/strict");
const { childEnvironment } = require("../environment.cjs");
const fs = require("node:fs");
const path = require("node:path");
test("desktop backend receives licensing and cloud backup settings without inheriting unrelated secrets", () => {
  const settings = {
    LICENSE_MODE: "verifier",
    LICENSE_PUBLIC_KEY: "public test key",
    LICENSE_INSTALLATION_ID: "installation test ID",
    CLOUD_BACKUP_MODE: "source",
    CLOUD_BACKUP_URL: "https://vault.example.test",
    CLOUD_BACKUP_PEERS: "[]",
    CLOUD_SYNC_MODE: "off",
    PATH: "test path",
  };
  assert.deepEqual(
    childEnvironment({
      ...settings,
      MONGODB_URI: "must not inherit",
      JWT_SECRET: "must not inherit",
      AWS_SECRET_ACCESS_KEY: "must not inherit",
      CLOUD_BACKUP_MAIL_TOKEN: "vault secret must not inherit",
    }),
    settings,
  );
  const issuer = childEnvironment({
    LICENSE_MODE: "issuer",
    LICENSE_PRIVATE_KEY: "owner-only test key",
    LICENSE_OWNER_ID: "owner test ID",
  });
  assert.equal(issuer.LICENSE_PRIVATE_KEY, "owner-only test key");
  assert.match(
    fs.readFileSync(path.resolve(__dirname, "../main.cjs"), "utf8"),
    /env: childEnvironment\(\)/,
  );
  assert.match(
    fs.readFileSync(path.resolve(__dirname, "../build.cjs"), "utf8"),
    /"environment.cjs"/,
  );
});

test("online activation origin reaches the verifier backend without inheriting owner mail secrets", () => {
  const env = childEnvironment({
    LICENSE_MODE: "verifier",
    LICENSE_ACTIVATION_URL: "https://issuer.example.test",
    EMAIL_ADAPTER_TOKEN: "owner-mail-secret",
    REGISTRATION_OTP_SECRET: "owner-otp-secret",
    SELF_REGISTRATION_ENABLED: "true",
  });
  assert.equal(env.LICENSE_ACTIVATION_URL, "https://issuer.example.test");
  assert.equal(env.EMAIL_ADAPTER_TOKEN, undefined);
  assert.equal(env.REGISTRATION_OTP_SECRET, undefined);
  assert.equal(env.SELF_REGISTRATION_ENABLED, undefined);
});
test("configured issuer forwards registration and notification settings to its own backend", async () => {
  const settings = {
    LICENSE_MODE: "issuer",
    SELF_REGISTRATION_ENABLED: "true",
    SELF_REGISTRATION_PACKAGE_ID: "standard",
    EMAIL_NOTIFICATIONS_ENABLED: "true",
    EMAIL_ADAPTER_URL: "https://mail.example.test/send",
    EMAIL_ADAPTER_TOKEN: "t".repeat(40),
    REGISTRATION_OTP_SECRET: "o".repeat(40),
  };
  assert.deepEqual(childEnvironment(settings), settings);
  const { readRegistrationConfig } =
    await import("../../backend/src/services/email.js");
  const config = readRegistrationConfig(childEnvironment(settings));
  assert.equal(config.SELF_REGISTRATION_ENABLED, true);
  assert.equal(config.EMAIL_NOTIFICATIONS_ENABLED, true);
  assert.equal(config.SELF_REGISTRATION_PACKAGE_ID, "standard");
});
