const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  connectionInput,
  validateAddress,
  certificateMatches,
  detectedServerUrl,
} = require("../network.cjs");
test("Main Server detects one private interface and requires a choice for ambiguous networks", () => {
  const entry = (address, internal = false) => ({
    address,
    internal,
    family: "IPv4",
  });
  assert.equal(
    detectedServerUrl({
      wifi: [entry("10.29.37.101")],
      loop: [entry("127.0.0.1", true)],
    }),
    "https://10.29.37.101:5443",
  );
  assert.throws(
    () => detectedServerUrl({ wifi: [entry("8.8.8.8")] }),
    /No private LAN/,
  );
  assert.throws(
    () =>
      detectedServerUrl({ wifi: [entry("10.0.0.2"), entry("192.168.1.2")] }),
    /Several private LAN/,
  );
  assert.throws(
    () => connectionInput({ mode: "client", serverUrl: "" }),
    /Enter an HTTPS/,
  );
});
test("connection modes reject plaintext, public hosts, credentials, paths and missing pins", async () => {
  assert.deepEqual(connectionInput({ mode: "standalone" }), {
    mode: "standalone",
  });
  for (const serverUrl of [
    "http://192.168.1.2:5443",
    "https://8.8.8.8:5443",
    "https://example.com:5443",
    "https://user:pw@192.168.1.2:5443",
    "https://192.168.1.2:5443/path",
    "https://192.168.1.2:27028",
  ])
    assert.throws(() => connectionInput({ mode: "server", serverUrl }));
  assert.throws(() =>
    connectionInput({ mode: "client", serverUrl: "https://192.168.1.2:5443" }),
  );
  assert.equal(
    connectionInput({
      mode: "client",
      serverUrl: "https://192.168.1.2:5443/",
      fingerprint: "ab:".repeat(31) + "ab",
    }).fingerprint,
    "AB".repeat(32),
  );
  await validateAddress({
    mode: "server",
    serverUrl: "https://127.0.0.1:5443",
  });
  await assert.rejects(
    validateAddress({
      mode: "server",
      serverUrl: "https://192.168.254.254:5443",
    }),
  );
  assert.equal(
    certificateMatches("invalid", "127.0.0.1", "AA".repeat(32)),
    false,
  );
});

test("LAN setup accepts a private IP shortcut and formatted fingerprints without weakening validation", () => {
  assert.deepEqual(
    connectionInput({
      mode: "client",
      serverUrl: " 192.168.1.20 ",
      fingerprint: "ab ".repeat(32),
    }),
    {
      mode: "client",
      serverUrl: "https://192.168.1.20:5443",
      fingerprint: "AB".repeat(32),
    },
  );
  assert.equal(
    connectionInput({ mode: "server", serverUrl: "192.168.1.20:5444" })
      .serverUrl,
    "https://192.168.1.20:5444",
  );
  for (const serverUrl of [
    "8.8.8.8",
    "school.example.com",
    "192.168.1.20:27028",
    "http://192.168.1.20:5443",
  ])
    assert.throws(() =>
      connectionInput({
        mode: "client",
        serverUrl,
        fingerprint: "AB".repeat(32),
      }),
    );
});
