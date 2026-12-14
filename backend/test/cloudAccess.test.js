import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import {
  cloudReplicaAge,
  cloudReplicaBlocked,
} from "../../frontend/src/lib/cloudAccess.js";
import { replicaFreshness } from "../src/services/cloudSync.js";
import { cloudPortalHandler } from "../src/services/cloudPortalHost.js";

test("remote freshness uses server age and monotonic elapsed time, fails closed on disconnect and expiry", () => {
  const replica = {
    paired: true,
    ageSeconds: 298,
    observedAt: 1000,
    maxAgeSeconds: 300,
    stale: false,
  };
  assert.equal(cloudReplicaAge(replica, 2000), 299);
  assert.equal(cloudReplicaBlocked(replica, false, 2000), false);
  assert.equal(cloudReplicaBlocked(replica, false, 4001), true);
  assert.equal(cloudReplicaBlocked(replica, true, 1000), true);
  assert.equal(cloudReplicaBlocked(null), true);
  assert.equal(cloudReplicaBlocked({ ...replica, paired: false }), true);
  assert.equal(cloudReplicaBlocked({ ...replica, stale: true }), true);
  const now = new Date("2026-12-10T10:00:00Z");
  assert.equal(replicaFreshness(null, now).stale, true);
  assert.equal(
    replicaFreshness({ capturedAt: new Date(+now + 31000) }, now).stale,
    true,
  );
  assert.equal(
    replicaFreshness({ capturedAt: new Date(+now - 301000) }, now).stale,
    true,
  );
});

test("same-origin receiver hosting reuses gateway origin checks, SPA routes and secret-file fences", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "bigi-cloud-host-"));
  try {
    await fs.writeFile(
      path.join(dir, "index.html"),
      "<html>Isolated portal fixture</html>",
    );
    await fs.writeFile(path.join(dir, ".env"), "FIXTURE_SECRET");
    const api = express();
    api.get("/api/health", (_req, res) => res.json({ ok: true }));
    assert.equal(cloudPortalHandler({}, api), api);
    assert.throws(() =>
      cloudPortalHandler(
        { CLOUD_PORTAL_STATIC: true, CLOUD_SYNC_MODE: "source" },
        api,
        dir,
      ),
    );
    const app = cloudPortalHandler(
      {
        CLOUD_PORTAL_STATIC: true,
        CLOUD_SYNC_MODE: "receiver",
        FRONTEND_ORIGIN: "https://portal.example.test",
      },
      api,
      dir,
    );
    const own = (url) =>
      request(app).get(url).set("Host", "portal.example.test");
    await own("/parent/dashboard")
      .expect(200)
      .expect(/Isolated portal fixture/);
    await own("/api/health").expect(200);
    const connection = await own("/api/connection").expect(200);
    assert.equal(connection.body.mode, "remote");
    assert.equal(connection.body.serverUrl, null);
    await own("/.env").expect(404);
    await own("/api/backups").expect(403);
    await own("/api/health")
      .set("Origin", "https://attacker.example")
      .expect(403);
    await request(app)
      .get("/parent/dashboard")
      .set("Host", "attacker.example")
      .expect(403);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
