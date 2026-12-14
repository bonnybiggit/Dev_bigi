import { test } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import bcrypt from "bcrypt";
import request from "supertest";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { createApp } from "../src/app.js";
import { User } from "../src/models/User.js";
import { School } from "../src/models/School.js";
test("customer recovery session is local, limited to recovery and revoked once a school exists", async () => {
  const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  try {
    await mongoose.connect(mongo.getUri("temporary_recovery_test"));
    const config = {
      NODE_ENV: "test",
      DESKTOP_MODE: true,
      LICENSE_MODE: "verifier",
      FRONTEND_ORIGIN: "http://localhost:5173",
      JWT_SECRET: "temporary-recovery-secret-at-least-32-characters",
    };
    const app = createApp(config),
      client = request.agent(app),
      password = "Recovery-password-123!";
    const user = await User.create({
      name: "Temporary Recovery",
      email: "recovery@test.local",
      role: "super_admin",
      passwordHash: await bcrypt.hash(password, 4),
    });
    const sign = (path) =>
      client
        .post(path)
        .set("Origin", config.FRONTEND_ORIGIN)
        .send({ email: user.email, password });
    assert.equal((await sign("/api/auth/recovery-login")).status, 403);
    await mongoose.connection.db
      .collection("_desktopInstallation")
      .insertOne({ _id: "installation", mode: "recovery", ownerId: user._id });
    assert.equal((await sign("/api/auth/login")).status, 403);
    const login = await sign("/api/auth/recovery-login");
    assert.equal(login.status, 200, JSON.stringify(login.body));
    assert(login.body.user.recoveryOnly);
    assert.equal(
      (await client.get("/api/auth/me")).body.user.recoveryOnly,
      true,
    );
    assert.equal((await client.get("/api/schools")).status, 403);
    assert.equal((await client.get("/api/backups")).status, 403);
    assert.equal(
      (await client.get("/api/school-backups/replacement")).status,
      200,
    );
    const remoteApp = createApp({ ...config, DESKTOP_MODE: false });
    assert.equal(
      (
        await request(remoteApp)
          .post("/api/auth/recovery-login")
          .set("Origin", config.FRONTEND_ORIGIN)
          .send({ email: user.email, password })
      ).status,
      403,
    );
    await School.create({
      name: "Restored School",
      schoolType: "Primary",
      city: "Lagos",
      country: "Nigeria",
      createdBy: user._id,
    });
    assert.equal((await client.get("/api/auth/me")).status, 403);
    assert.equal(
      (await client.get("/api/school-backups/replacement")).status,
      403,
    );
    assert.equal((await sign("/api/auth/recovery-login")).status, 403);
    assert.equal((await sign("/api/auth/login")).status, 403);
  } finally {
    await mongoose.disconnect();
    await mongo.stop();
  }
});
