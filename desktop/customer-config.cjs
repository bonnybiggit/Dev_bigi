const { createPublicKey, createHash } = require("node:crypto");
const { isIP } = require("node:net");
function readCustomerConfig(value = require("./customer-config.json")) {
  const keys = [
    "issuerUrl",
    "frontendUrl",
    "defaultPackageId",
    "licensePublicKey",
  ];
  if (
    !value ||
    Object.keys(value).length !== keys.length ||
    keys.some((key) => typeof value[key] !== "string")
  )
    throw new Error(
      "Customer public configuration is missing or contains unexpected fields.",
    );
  for (const name of ["issuerUrl", "frontendUrl"]) {
    const url = new URL(value[name]);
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
      throw new Error("Customer services require public HTTPS origins.");
  }
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(value.defaultPackageId))
    throw new Error("Invalid customer package ID.");
  if (
    !/^-----BEGIN PUBLIC KEY-----\r?\n[A-Za-z0-9+/=\r\n]+\r?\n-----END PUBLIC KEY-----\s*$/.test(
      value.licensePublicKey,
    )
  )
    throw new Error(
      "Customer configuration requires a public-key-only SPKI PEM.",
    );
  const key = createPublicKey(value.licensePublicKey);
  if (key.asymmetricKeyType !== "ed25519")
    throw new Error("Customer licensing requires an Ed25519 public key.");
  return Object.freeze({
    ...value,
    licensePublicKey: key.export({ type: "spki", format: "pem" }),
  });
}
function verifierEnvironment(config = readCustomerConfig()) {
  return {
    LICENSE_MODE: "verifier",
    LICENSE_PUBLIC_KEY: config.licensePublicKey,
    LICENSE_ACTIVATION_URL: config.issuerUrl,
  };
}
function publicKeyFingerprint(config = readCustomerConfig()) {
  return createHash("sha256")
    .update(
      createPublicKey(config.licensePublicKey).export({
        type: "spki",
        format: "der",
      }),
    )
    .digest("hex");
}
module.exports = {
  readCustomerConfig,
  verifierEnvironment,
  publicKeyFingerprint,
};
