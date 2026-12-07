import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import https from "node:https";
import request from "supertest";
import {
  ResendAdapter,
  readEmailAdapterConfig,
} from "../src/services/resendAdapter.js";
import { createEmailAdapterApp } from "../src/emailAdapterApp.js";
import { brandedEmail, sendEmail } from "../src/services/email.js";
import { EmailOutbox } from "../src/services/emailOutbox.js";
import { cloudJson } from "../src/services/cloudProtocol.js";

function memoryDB() {
  const tables = new Map();
  function matches(row, filter) {
    return Object.entries(filter).every(([key, expected]) => {
      if (key === "$or") return expected.some((value) => matches(row, value));
      const actual = row[key];
      if (
        expected &&
        typeof expected === "object" &&
        !(expected instanceof Date)
      )
        return Object.entries(expected).every(([op, value]) => {
          if (op === "$in") return value.includes(actual);
          if (op === "$lte") return actual <= value;
          if (op === "$exists") return (actual !== undefined) === value;
          throw new Error("Unsupported mock filter: " + op);
        });
      return actual === expected;
    });
  }
  const db = {
    collection(name) {
      if (tables.has(name)) return tables.get(name);
      const rows = new Map();
      const update = (row, change, inserted) => {
        Object.assign(row, structuredClone(change.$set || {}));
        if (inserted)
          Object.assign(row, structuredClone(change.$setOnInsert || {}));
        for (const [key, amount] of Object.entries(change.$inc || {}))
          row[key] = (row[key] || 0) + amount;
        for (const key of Object.keys(change.$unset || {})) delete row[key];
      };
      const table = {
        rows,
        async createIndex() {},
        async insertOne(row) {
          if (rows.has(row._id))
            throw Object.assign(new Error("Duplicate"), { code: 11000 });
          rows.set(row._id, structuredClone(row));
        },
        async findOne(filter) {
          return structuredClone(
            [...rows.values()].find((row) => matches(row, filter)) || null,
          );
        },
        async updateOne(filter, change, options = {}) {
          let row = [...rows.values()].find((row) => matches(row, filter));
          const inserted = !row;
          if (!row && !options.upsert) return { modifiedCount: 0 };
          if (!row) {
            row = { _id: filter._id };
            rows.set(row._id, row);
          }
          update(row, change, inserted);
          return { modifiedCount: 1 };
        },
        async findOneAndUpdate(filter, change) {
          const row = [...rows.values()].find((row) => matches(row, filter));
          if (!row) return null;
          update(row, change, false);
          return structuredClone(row);
        },
      };
      tables.set(name, table);
      return table;
    },
  };
  return db;
}

test("provider rejection retains only safe diagnostics and keeps the retry identity", async () => {
  const db = memoryDB(),
    cfg = config(),
    email = message();
  const adapter = new ResendAdapter(cfg, {
    db,
    send: async () => {
      throw Object.assign(new Error("secret raw provider response 123456"), {
        status: 403,
        providerCode: "validation_error",
      });
    },
  });
  await assert.rejects(
    adapter.deliver(email),
    (e) => e.code === "EMAIL_PROVIDER_REJECTED",
  );
  const receipt = await db
    .collection("_resendDeliveryReceipts")
    .findOne({ _id: email.requestId });
  assert.equal(receipt.lastProviderStatus, 403);
  assert.equal(receipt.lastProviderCode, "validation_error");
  assert.equal(receipt.state, "pending");
  assert(!JSON.stringify(receipt).includes("123456"));
  assert(!JSON.stringify(receipt).includes(email.to));
});
const config = () =>
  readEmailAdapterConfig({
    MONGODB_URI: "mongodb://unused.invalid/adapter_mock",
    EMAIL_ADAPTER_TOKEN: "adapter-test-token-".repeat(3),
    RESEND_API_KEY: "re_mock_credential_for_tests_only",
    EMAIL_FROM: "BigiSchool <mail@example.test>",
  });
const message = () => ({
  requestId: randomUUID(),
  to: "school@example.test",
  ...brandedEmail("Verify email", ["Your code is 123456."]),
});

test("adapter configuration requires authentication, API key and one safe configured sender", () => {
  const good = config();
  for (const replacement of [
    { EMAIL_ADAPTER_TOKEN: "" },
    { RESEND_API_KEY: "" },
    { EMAIL_FROM: "A <a@example.test>, B <b@example.test>" },
    { EMAIL_FROM: "a@example.test, B <b@example.test>" },
    { EMAIL_FROM: "a@example.test\r\nBcc: other@example.test" },
  ])
    assert.throws(() =>
      readEmailAdapterConfig({
        ...good,
        PORT: String(good.PORT),
        ...replacement,
      }),
    );
  assert.throws(() => createEmailAdapterApp({}), /authentication/);
});

test("HTTP authentication precedes parsing and delivery; browser, forged sender, extra recipient and oversized requests fail closed", async () => {
  let calls = 0;
  const cfg = config(),
    db = memoryDB();
  const adapter = new ResendAdapter(cfg, {
    db,
    send: async () => {
      calls++;
      return { id: randomUUID() };
    },
  });
  const app = createEmailAdapterApp(cfg, { adapter });
  await request(app)
    .post("/api/email/send")
    .set("Content-Type", "application/json")
    .send("{bad")
    .expect(401);
  await request(app)
    .post("/api/email/send")
    .set("Authorization", "Bearer wrong")
    .send(message())
    .expect(401);
  const post = (body) =>
    request(app)
      .post("/api/email/send")
      .set("Authorization", `Bearer ${cfg.EMAIL_ADAPTER_TOKEN}`)
      .send(body);
  await post(message())
    .set("Origin", "https://customer.example.test")
    .expect(403);
  for (const change of [
    { from: "attacker@example.test" },
    { cc: "other@example.test" },
    { to: ["a@example.test", "b@example.test"] },
    { subject: "Header\r\ninjection" },
    { fromName: "Another sender" },
    { requestId: "not-a-uuid" },
  ])
    await post({ ...message(), ...change }).expect(400);
  await post({ ...message(), text: "a".repeat(140000) }).expect(413);
  await request(app)
    .post("/api/email/send")
    .set("Authorization", `Bearer ${cfg.EMAIL_ADAPTER_TOKEN}`)
    .set("Content-Type", "application/json")
    .send("{bad")
    .expect(400);
  assert.equal(calls, 0);
  assert.equal(db.collection("_resendDeliveryReceipts").rows.size, 0);
});

test("existing email service contract reaches Resend with pinned sender and stable idempotency header; completed retries survive restart", async () => {
  const cfg = config(),
    db = memoryDB(),
    id = randomUUID(),
    sent = [];
  let now = new Date();
  const provider = async (...args) => {
    sent.push(args);
    return { id };
  };
  const adapter = new ResendAdapter(cfg, {
    db,
    send: provider,
    now: () => now,
  });
  const app = createEmailAdapterApp(cfg, { adapter }),
    email = message();
  const transport = async (origin, route, packet, options) => {
    assert.equal(origin, "https://adapter.example.test");
    assert.equal(route, "/api/email/send");
    const response = await request(app)
      .post(route)
      .set("Authorization", options.authorization)
      .send(packet);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body;
  };
  const issuerConfig = {
    EMAIL_ADAPTER_URL: "https://adapter.example.test/api/email/send",
    EMAIL_ADAPTER_TOKEN: cfg.EMAIL_ADAPTER_TOKEN,
  };
  assert.equal(
    (await sendEmail(issuerConfig, email, { send: transport })).id,
    id,
  );
  const [origin, route, payload, options] = sent[0];
  assert.equal(origin, "https://api.resend.com");
  assert.equal(route, "/emails");
  assert.equal(payload.from, cfg.EMAIL_FROM);
  assert.deepEqual(payload.to, [email.to]);
  assert.equal(options.authorization, `Bearer ${cfg.RESEND_API_KEY}`);
  assert.equal(options.idempotencyKey, `bigischool-email/${email.requestId}`);
  now = new Date(+now + 48 * 3600000);
  const restarted = new ResendAdapter(cfg, {
    db,
    send: provider,
    now: () => now,
  });
  assert.equal((await restarted.deliver(email)).id, id);
  assert.equal(sent.length, 1);
  const serialized = JSON.stringify([
    ...db.collection("_resendDeliveryReceipts").rows.values(),
  ]);
  for (const secret of [
    cfg.RESEND_API_KEY,
    cfg.EMAIL_ADAPTER_TOKEN,
    email.to,
    "123456",
  ])
    assert(!serialized.includes(secret));
  await assert.rejects(
    restarted.deliver({ ...email, text: "Changed content" }),
    (error) => error.status === 409,
  );
  await assert.rejects(
    new ResendAdapter(
      { ...cfg, EMAIL_FROM: "changed@example.test" },
      { db, send: provider },
    ).deliver(email),
    (error) => error.status === 409,
  );
});

test("concurrent instances use a durable lease and return the original delivery receipt", async () => {
  const cfg = config(),
    db = memoryDB(),
    email = message(),
    id = randomUUID();
  let release,
    started,
    calls = 0;
  const ready = new Promise((resolve) => {
    started = resolve;
  });
  const send = async () => {
    calls++;
    started();
    await new Promise((resolve) => {
      release = resolve;
    });
    return { id };
  };
  const first = new ResendAdapter(cfg, { db, send }).deliver(email);
  await ready;
  const second = new ResendAdapter(cfg, { db, send });
  await assert.rejects(second.deliver(email), (error) => error.status === 503);
  release();
  assert.equal((await first).id, id);
  assert.equal((await second.deliver(email)).id, id);
  assert.equal(calls, 1);
});

test("ambiguous timeouts retry the same provider key, but stop before the provider's 24-hour expiry", async () => {
  const cfg = config(),
    db = memoryDB(),
    email = message(),
    keys = [];
  let now = new Date(),
    accepted = false;
  const providerId = randomUUID();
  const send = async (_origin, _route, _body, options) => {
    keys.push(options.idempotencyKey);
    if (!accepted) {
      accepted = true;
      throw new Error("Accepted, response lost; private provider details");
    }
    return { id: providerId };
  };
  const adapter = new ResendAdapter(cfg, { db, send, now: () => now });
  await assert.rejects(
    adapter.deliver(email),
    (error) => error.status === 503 && !error.message.includes("private"),
  );
  assert.equal((await adapter.deliver(email)).id, providerId);
  assert.deepEqual(keys, Array(2).fill(`bigischool-email/${email.requestId}`));
  const unresolved = message();
  const failing = new ResendAdapter(cfg, {
    db,
    now: () => now,
    send: async () => {
      throw Error("Timeout");
    },
  });
  await assert.rejects(failing.deliver(unresolved));
  now = new Date(+now + 23 * 3600000);
  await assert.rejects(
    failing.deliver(unresolved),
    (error) => error.code === "DELIVERY_REVIEW_REQUIRED",
  );
});

test("crash leases recover with the original key; receipt write failures do not create a new delivery", async () => {
  const cfg = config(),
    db = memoryDB(),
    email = message(),
    providerId = randomUUID();
  let now = new Date(),
    calls = 0;
  const send = async () => {
    calls++;
    return { id: providerId };
  };
  const receipts = db.collection("_resendDeliveryReceipts"),
    update = receipts.updateOne.bind(receipts);
  let failOnce = true;
  receipts.updateOne = async (filter, change, options) => {
    if (change.$set?.state === "sent" && failOnce) {
      failOnce = false;
      throw Error("Storage failed after send");
    }
    return update(filter, change, options);
  };
  const adapter = new ResendAdapter(cfg, { db, send, now: () => now });
  await assert.rejects(adapter.deliver(email));
  const row = receipts.rows.get(email.requestId);
  row.state = "processing";
  row.leaseUntil = new Date(+now + 90000);
  row.leaseId = "crashed-worker";
  await assert.rejects(adapter.deliver(email), (error) => error.status === 503);
  now = new Date(+now + 90001);
  assert.equal((await adapter.deliver(email)).id, providerId);
  assert.equal(calls, 2);
});

test("provider errors and malformed acknowledgements remain retryable without exposing credentials or message content", async () => {
  const cfg = config();
  for (const send of [
    async () => {
      throw Object.assign(new Error(cfg.RESEND_API_KEY), { status: 429 });
    },
    async () => ({ id: "bad-response" }),
  ]) {
    const app = createEmailAdapterApp(cfg, {
      adapter: new ResendAdapter(cfg, { db: memoryDB(), send }),
    });
    const response = await request(app)
      .post("/api/email/send")
      .set("Authorization", `Bearer ${cfg.EMAIL_ADAPTER_TOKEN}`)
      .send(message());
    assert.equal(response.status, 503);
    assert.equal(response.headers["retry-after"], "5");
    assert(!JSON.stringify(response.body).includes(cfg.RESEND_API_KEY));
    assert(!JSON.stringify(response.body).includes("123456"));
  }
});

test("a committed receipt whose storage acknowledgement is lost is never reset or resent", async () => {
  const cfg = config(),
    db = memoryDB(),
    email = message(),
    id = randomUUID();
  let calls = 0,
    failOnce = true;
  const receipts = db.collection("_resendDeliveryReceipts"),
    update = receipts.updateOne.bind(receipts);
  receipts.updateOne = async (filter, change, options) => {
    const result = await update(filter, change, options);
    if (change.$set?.state === "sent" && failOnce) {
      failOnce = false;
      throw Error("Committed but acknowledgement lost");
    }
    return result;
  };
  const adapter = new ResendAdapter(cfg, {
    db,
    send: async () => {
      calls++;
      return { id };
    },
  });
  await assert.rejects(adapter.deliver(email));
  assert.equal(receipts.rows.get(email.requestId).state, "sent");
  assert.equal((await adapter.deliver(email)).id, id);
  assert.equal(calls, 1);
});

test("authenticated sending is throttled and health reports database unavailability", async () => {
  const cfg = config();
  let calls = 0;
  const app = createEmailAdapterApp(cfg, {
    adapter: {
      deliver: async () => {
        calls++;
        return { id: "mock" };
      },
    },
    healthy: () => false,
  });
  await request(app).get("/health").expect(503);
  for (let n = 0; n < 120; n++)
    await request(app)
      .post("/api/email/send")
      .set("Authorization", `Bearer ${cfg.EMAIL_ADAPTER_TOKEN}`)
      .send(message())
      .expect(200);
  await request(app)
    .post("/api/email/send")
    .set("Authorization", `Bearer ${cfg.EMAIL_ADAPTER_TOKEN}`)
    .send(message())
    .expect(429);
  assert.equal(calls, 120);
});

test("the encrypted existing outbox retains its request ID when adapter delivery is retried", async () => {
  const cfg = {
    ...config(),
    EMAIL_NOTIFICATIONS_ENABLED: true,
    REGISTRATION_OTP_SECRET: "mock-secret-".repeat(4),
  };
  const db = memoryDB();
  let now = new Date(),
    calls = 0;
  const ids = [];
  const outbox = new EmailOutbox(cfg, {
    db,
    now: () => now,
    mail: async (_config, email) => {
      ids.push(email.requestId);
      if (++calls === 1) throw Error("Adapter unavailable");
    },
  });
  outbox.eligible = async () => true;
  const email = message();
  delete email.requestId;
  await outbox.enqueue("welcome:test", email);
  await outbox.deliver(1);
  now = new Date(+now + 61000);
  await outbox.deliver(1);
  assert.equal(ids.length, 2);
  assert.equal(ids[0], ids[1]);
  assert.equal(
    [...db.collection("_emailOutbox").rows.values()][0].status,
    "sent",
  );
});

test("shared HTTPS transport forwards idempotency keys without making a real network request", async () => {
  let captured;
  const mocked = mock.method(https, "request", (_url, options, callback) => {
    captured = options;
    const req = new EventEmitter();
    req.destroy = (error) => req.emit("error", error);
    req.end = () =>
      queueMicrotask(() => {
        const response = new EventEmitter();
        response.statusCode = 200;
        callback(response);
        response.emit("data", JSON.stringify({ id: "mock" }));
        response.emit("end");
        req.emit("close");
      });
    return req;
  });
  try {
    await cloudJson(
      "https://api.resend.com",
      "/emails",
      {},
      {
        resolve: async () => [{ address: "8.8.8.8", family: 4 }],
        idempotencyKey: "bigischool-email/mock",
        authorization: "Bearer mocked",
      },
    );
    assert.equal(captured.headers["Idempotency-Key"], "bigischool-email/mock");
    assert.equal(captured.rejectUnauthorized, true);
    await assert.rejects(
      cloudJson(
        "https://api.resend.com",
        "/emails",
        {},
        { idempotencyKey: "bad\r\nheader" },
      ),
    );
  } finally {
    mocked.mock.restore();
  }
});
