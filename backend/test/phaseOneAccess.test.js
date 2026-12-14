import { test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import jwt from "jsonwebtoken";
import { createApp } from "../src/app.js";
import { User } from "../src/models/User.js";
const config = {
  NODE_ENV: "test",
  JWT_SECRET: "phase-one-access-test-secret-at-least-32",
  FRONTEND_ORIGIN: "http://localhost:5173",
  LICENSE_MODE: "verifier",
};
test("customer installation hides owner login and rejects existing owner sessions", async (t) => {
  const app = createApp(config);
  assert.equal(
    (await request(app).get("/api/auth/installation")).body.ownerAccess,
    false,
  );
  assert.equal(
    (
      await request(app)
        .post("/api/auth/login")
        .set("Origin", config.FRONTEND_ORIGIN)
        .send({})
    ).status,
    403,
  );
  const id = "507f1f77bcf86cd799439011";
  t.mock.method(User, "findById", () => ({
    select: async () => ({
      id,
      role: "super_admin",
      isActive: true,
      sessionVersion: 0,
    }),
  }));
  const token = jwt.sign({ version: 0 }, config.JWT_SECRET, {
    subject: id,
    algorithm: "HS256",
    issuer: "dev-bigi",
    audience: "dev-bigi-web",
  });
  assert.equal(
    (
      await request(app)
        .get("/api/auth/me")
        .set("Cookie", "dev_bigi_session=" + token)
    ).status,
    403,
  );
});
