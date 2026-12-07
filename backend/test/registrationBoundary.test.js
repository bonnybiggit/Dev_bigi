import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import https from "node:https";
import mongoose from "mongoose";
import request from "supertest";
import { createApp } from "../src/app.js";
import { cloudJson } from "../src/services/cloudProtocol.js";
import { User } from "../src/models/User.js";
import { School } from "../src/models/School.js";

const config = {
  NODE_ENV: "test",
  JWT_SECRET: "isolated-registration-boundary-test-secret",
  FRONTEND_ORIGIN: "https://frontend.example.test",
  LICENSE_MODE: "issuer",
  SELF_REGISTRATION_ENABLED: true,
  REGISTRATION_OTP_SECRET: "mock-otp-secret-".repeat(3),
};
const details = {
  account: {
    name: "School Admin",
    email: "school@example.test",
    password: "Isolated-test-password",
  },
  school: {
    name: "School",
    city: "Lagos",
    country: "Nigeria",
    schoolType: "Primary",
  },
};
function database() {
  return {
    collection: () => ({
      createIndex: async () => {},
      findOne: async () => null,
      findOneAndUpdate: async () => ({ count: 1 }),
      insertOne: async () => {
        throw Error("Unexpected write in boundary test");
      },
    }),
  };
}

test("issuer permits only exact registration routes without Origin; browser and non-issuer boundaries stay enforced", async () => {
  const previous = mongoose.connection.db;
  mongoose.connection.db = database();
  try {
    const issuer = createApp(config);
    for (const suffix of [
      "",
      "/verify",
      "/complete",
      "/status",
      "/challenge",
      "/status/",
    ]) {
      const response = await request(issuer)
        .post("/api/registration" + suffix)
        .send({});
      assert.equal(
        response.status,
        400,
        suffix + ": " + JSON.stringify(response.body),
      );
      assert.equal(response.body.message, "Please check the submitted data.");
    }
    for (const suffix of ["/status", "/challenge"]) {
      const rejected = await request(issuer)
        .post("/api/registration" + suffix)
        .set("Origin", "https://untrusted.example.test")
        .send({});
      assert.equal(rejected.status, 403);
      assert.equal(rejected.body.message, "Untrusted request origin.");
      await request(issuer)
        .post("/api/registration" + suffix)
        .set("Origin", config.FRONTEND_ORIGIN)
        .send({})
        .expect(400);
    }
    for (const route of [
      "/api/registration/status/extra",
      "/api/registration/challenge/extra",
      "/api/auth/login",
      "/api/licenses/import",
    ]) {
      const response = await request(issuer).post(route).send({});
      assert.equal(response.status, 403, route);
      assert.equal(response.body.message, "Untrusted request origin.");
    }
    await request(createApp({ ...config, LICENSE_MODE: "verifier" }))
      .post("/api/registration/status")
      .send({})
      .expect(403);
    const disabled = await request(
      createApp({ ...config, SELF_REGISTRATION_ENABLED: false }),
    )
      .post("/api/registration/status")
      .send({});
    assert.equal(disabled.status, 403);
    assert.equal(disabled.body.message, "Self-registration is unavailable.");
  } finally {
    mongoose.connection.db = previous;
  }
});

test("issuer identifies duplicate email and customer proxy displays only the safe conflict message", async (t) => {
  const previous = mongoose.connection.db;
  mongoose.connection.db = database();
  t.mock.method(User, "exists", async () => ({ _id: "existing-owner" }));
  t.mock.method(User, "countDocuments", () => ({ session: async () => 0 }));
  t.mock.method(School, "countDocuments", () => ({ session: async () => 0 }));
  try {
    const conflict = await request(createApp(config))
      .post("/api/registration")
      .send(details);
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.code, "REGISTRATION_EMAIL_IN_USE");
    assert.match(conflict.body.message, /different email/);
    const customerConfig = {
      ...config,
      DESKTOP_MODE: true,
      LICENSE_MODE: "verifier",
      LICENSE_ACTIVATION_URL: "https://issuer.example.test",
      LICENSE_INSTALLATION_ID: "d3fc5647-fb8f-40ac-bb77-56db8e678a2a",
    };
    for (const recognized of [true, false]) {
      const customer = createApp(customerConfig, {
        registrationTransport: async () => {
          throw Object.assign(
            Error("private upstream detail must not escape"),
            {
              status: 409,
              ...(recognized
                ? { registrationCode: "REGISTRATION_EMAIL_IN_USE" }
                : {}),
            },
          );
        },
      });
      const result = await request(customer)
        .post("/api/registration")
        .set("Origin", config.FRONTEND_ORIGIN)
        .send(details);
      assert.equal(result.status, 409);
      assert(!JSON.stringify(result.body).includes("private upstream"));
      if (recognized) {
        assert.equal(result.body.code, "REGISTRATION_EMAIL_IN_USE");
        assert.match(result.body.message, /different email/);
        assert.match(result.body.message, /owner account separate/);
      } else
        assert.match(
          result.body.message,
          /Registration or verification was not accepted/,
        );
    }
  } finally {
    mongoose.connection.db = previous;
  }
});

test("HTTPS transport recognizes only fixed duplicate-email responses on registration routes", async () => {
  let responseBody,
    status = 409;
  const stub = mock.method(https, "request", (_url, _options, callback) => {
    const req = new EventEmitter();
    req.destroy = (error) => req.emit("error", error);
    req.end = () =>
      queueMicrotask(() => {
        const response = new EventEmitter();
        response.statusCode = status;
        callback(response);
        response.emit("data", JSON.stringify(responseBody));
        response.emit("end");
        req.emit("close");
      });
    return req;
  });
  try {
    for (const sample of [
      {
        body: {
          code: "REGISTRATION_EMAIL_IN_USE",
          message: "private arbitrary detail",
        },
        route: "/api/registration",
        expected: true,
      },
      {
        body: {
          message: "An account already uses this email. Sign in instead.",
        },
        route: "/api/registration/challenge",
        expected: true,
      },
      {
        body: { message: "private arbitrary detail" },
        route: "/api/registration",
        expected: false,
      },
      {
        body: { code: "REGISTRATION_EMAIL_IN_USE" },
        route: "/api/other",
        expected: false,
      },
      {
        body: { code: "REGISTRATION_EMAIL_IN_USE" },
        route: "/api/registration",
        status: 403,
        expected: false,
      },
    ]) {
      responseBody = sample.body;
      status = sample.status || 409;
      await assert.rejects(
        cloudJson(
          "https://issuer.example.test",
          sample.route,
          {},
          { resolve: async () => [{ address: "8.8.8.8", family: 4 }] },
        ),
        (error) => {
          assert.equal(Boolean(error.registrationCode), sample.expected);
          assert(!error.message.includes("private arbitrary"));
          return true;
        },
      );
    }
  } finally {
    stub.mock.restore();
  }
});
