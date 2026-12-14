import { test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { PNG } from "pngjs";
import jsQR from "jsqr";
import { lanConnection } from "../src/services/lanConnection.js";
import { desktopGateway } from "../src/services/desktopGateway.js";

test("LAN QR decodes to the exact HTTPS portal offline and contains no credentials", async () => {
  const info = await lanConnection({
    serverUrl: "https://192.168.1.20:5443",
    fingerprint: "AB".repeat(32),
    rootFingerprint: "CD".repeat(32),
    expiresAt: "2027-01-01T00:00:00.000Z",
    password: "never-public",
    pfx: "never-public",
  });
  const png = PNG.sync.read(
    Buffer.from(info.qrDataUrl.split(",")[1], "base64"),
  );
  const qr = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  assert.equal(qr.data, "https://192.168.1.20:5443/portals");
  assert(!JSON.stringify(info).includes("never-public"));
  assert.equal(info.rootFingerprint, "CD".repeat(32));
  await assert.rejects(
    lanConnection({
      serverUrl: "http://192.168.1.20:5443",
      fingerprint: "AB".repeat(32),
      rootFingerprint: "CD".repeat(32),
    }),
  );
  await assert.rejects(
    lanConnection({
      serverUrl: "https://192.168.1.20:5443",
      fingerprint: "AB".repeat(32),
      rootFingerprint: "wrong",
    }),
  );
});
test("connection discovery retains gateway host/origin controls and exposes only public metadata", async () => {
  const origin = "https://192.168.1.20:5443",
    info = await lanConnection({
      serverUrl: origin,
      fingerprint: "AB".repeat(32),
      rootFingerprint: "CD".repeat(32),
    });
  const gateway = desktopGateway({
    origin,
    lan: true,
    frontend: import.meta.dirname,
    api: (_req, res) => res.end(),
    connection: {
      ...info,
      rootCertificate: "private path",
      token: "private token",
      pfx: "private key",
    },
  });
  const data = await request(gateway)
    .get("/api/connection")
    .set("Host", "192.168.1.20:5443");
  assert.equal(data.status, 200);
  assert.equal(data.body.mode, "client");
  assert.equal(data.body.serverUrl, origin);
  for (const key of ["rootCertificate", "token", "pfx"])
    assert(!Object.hasOwn(data.body, key));
  assert.equal(
    (await request(gateway).get("/api/connection").set("Host", "evil.test"))
      .status,
    403,
  );
  assert.equal(
    (
      await request(gateway)
        .get("/api/connection")
        .set("Host", "192.168.1.20:5443")
        .set("Origin", "https://evil.test")
    ).status,
    403,
  );
  const local = desktopGateway({
    origin: "http://127.0.0.1:5443",
    token: "desktop-only",
    frontend: import.meta.dirname,
    api: (_req, res) => res.end(),
    connection: info,
  });
  assert.equal(
    (await request(local).get("/api/connection").set("Host", "127.0.0.1:5443"))
      .status,
    403,
  );
  assert.equal(
    (
      await request(local)
        .get("/api/connection")
        .set("Host", "127.0.0.1:5443")
        .set("x-desktop-token", "desktop-only")
    ).body.mode,
    "server",
  );
});
