import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import {
  LicenseService,
  licenseWriteExempt,
} from "../src/services/licenses.js";
import {
  OwnerConsoleService,
  revenueReport,
  reportInput,
} from "../src/services/ownerConsole.js";
import { DAY, verifyLicense } from "../src/services/licenseProtocol.js";
import { newSchoolCode } from "../src/models/School.js";
const clone = (value) => structuredClone(value),
  get = (row, key) =>
    key.split(".").reduce((value, part) => value?.[part], row);
function matches(row, filter) {
  return Object.entries(filter).every(([key, value]) => {
    if (key === "$and") return value.every((item) => matches(row, item));
    if (key === "$or") return value.some((item) => matches(row, item));
    const field = get(row, key);
    if (value && typeof value === "object" && !(value instanceof Date))
      return Object.entries(value).every(([operator, expected]) => {
        if (operator === "$in") return expected.includes(field);
        if (operator === "$ne") return field !== expected;
        if (operator === "$gt") return field > expected;
        if (operator === "$gte") return field >= expected;
        if (operator === "$lt") return field < expected;
        if (operator === "$lte") return field <= expected;
        if (operator === "$exists") return (field !== undefined) === expected;
        if (operator === "$regex")
          return new RegExp(expected, value.$options).test(field || "");
        if (operator === "$options") return true;
        throw Error("Unsupported fixture operator " + operator);
      });
    return field === value;
  });
}
function memoryDB() {
  let state = {};
  const db = {
    client: {
      startSession() {
        return {
          async withTransaction(work) {
            const snapshot = clone(state);
            try {
              return await work();
            } catch (error) {
              state = snapshot;
              throw error;
            }
          },
          async endSession() {},
        };
      },
    },
    collection(name) {
      const rows = () => (state[name] ||= []);
      const view = (row, projection) => {
        if (!projection) return clone(row);
        if (Object.values(projection).every((v) => !v)) {
          const result = clone(row);
          for (const key of Object.keys(projection)) delete result[key];
          return result;
        }
        return Object.fromEntries(
          Object.keys(projection)
            .filter((key) => projection[key])
            .map((key) => [key, clone(row[key])]),
        );
      };
      const table = {
        async createIndex() {},
        find(filter = {}, options = {}) {
          let offset = 0,
            limit = Infinity,
            sort = {};
          const cursor = {
            sort(value) {
              sort = value;
              return cursor;
            },
            skip(n) {
              offset = n;
              return cursor;
            },
            limit(n) {
              limit = n;
              return cursor;
            },
            async toArray() {
              return rows()
                .filter((row) => matches(row, filter))
                .sort((a, b) => {
                  for (const [key, dir] of Object.entries(sort)) {
                    if (get(a, key) < get(b, key)) return -dir;
                    if (get(a, key) > get(b, key)) return dir;
                  }
                  return 0;
                })
                .slice(offset, offset + limit)
                .map((row) => view(row, options.projection));
            },
          };
          return cursor;
        },
        async countDocuments(filter = {}) {
          return rows().filter((row) => matches(row, filter)).length;
        },
        async findOne(filter, options = {}) {
          const row = rows().find((row) => matches(row, filter));
          return row ? view(row, options.projection) : null;
        },
        async insertOne(row) {
          row = { _id: randomUUID(), ...row };
          if (rows().some((item) => item._id === row._id))
            throw Object.assign(Error("duplicate"), { code: 11000 });
          rows().push(clone(row));
          return { insertedId: row._id };
        },
        async replaceOne(filter, row, options = {}) {
          const index = rows().findIndex((item) => matches(item, filter));
          if (index >= 0)
            rows()[index] = { _id: rows()[index]._id, ...clone(row) };
          else if (options.upsert)
            rows().push({ ...clone(filter), ...clone(row) });
          return { modifiedCount: index >= 0 ? 1 : 0 };
        },
        async updateOne(filter, update, options = {}) {
          let row = rows().find((item) => matches(item, filter)),
            inserted = false;
          if (!row && options.upsert) {
            row = clone(filter);
            rows().push(row);
            inserted = true;
          }
          if (!row) return { modifiedCount: 0 };
          if (inserted) Object.assign(row, clone(update.$setOnInsert || {}));
          Object.assign(row, clone(update.$set || {}));
          for (const [key, value] of Object.entries(update.$inc || {}))
            row[key] = (row[key] || 0) + value;
          for (const [key, value] of Object.entries(update.$max || {}))
            if (!row[key] || row[key] < value) row[key] = value;
          return { modifiedCount: 1, upsertedCount: inserted ? 1 : 0 };
        },
        async findOneAndUpdate(filter, update, options = {}) {
          await table.updateOne(filter, update, options);
          return table.findOne(filter);
        },
      };
      return table;
    },
  };
  return db;
}
async function fixture() {
  const db = memoryDB(),
    keys = generateKeyPairSync("ed25519"),
    owner = { _id: "owner", role: "super_admin" },
    school = {
      _id: "a",
      schoolCode: newSchoolCode(),
      name: "Registered Academy",
      city: "Lagos",
      status: "active",
    },
    other = {
      _id: "b",
      schoolCode: newSchoolCode(),
      name: "Other Academy",
      city: "Abuja",
      status: "active",
    };
  let now = new Date("2026-12-03T08:00:00Z");
  const config = {
    LICENSE_MODE: "issuer",
    LICENSE_OWNER_ID: "owner",
    LICENSE_INSTALLATION_ID: randomUUID(),
    LICENSE_PUBLIC_KEY: keys.publicKey,
    LICENSE_PRIVATE_KEY: keys.privateKey,
  };
  const licenses = new LicenseService(config, { db, now: () => now }),
    service = new OwnerConsoleService(licenses);
  await db.collection("schools").insertOne(school);
  await db.collection("schools").insertOne(other);
  await licenses.savePackage(
    {
      id: "standard",
      name: "Standard",
      currency: "NGN",
      priceMinor: 10000,
      trialDays: 7,
      enabled: true,
    },
    owner,
  );
  const payment = (changes = {}) => ({
    schoolCode: school.schoolCode,
    reference: "BANK-001",
    method: "bank_transfer",
    currency: "NGN",
    amountMinor: 10000,
    paidAt: "2026-12-03T07:00:00.000Z",
    note: "Confirmed bank receipt",
    ...changes,
  });
  const command = (changes = {}) => ({
    requestId: randomUUID(),
    schoolCode: school.schoolCode,
    license: {
      installationId: config.LICENSE_INSTALLATION_ID,
      packageId: "standard",
      kind: "subscription",
      term: "First term",
      startsAt: "2026-12-03T08:00:00.000Z",
      expiresAt: "2027-01-03T08:00:00.000Z",
      reason: "Confirmed school payment",
    },
    ...changes,
  });
  return {
    db,
    config,
    licenses,
    service,
    owner,
    school,
    other,
    payment,
    command,
    setNow: (value) => {
      now = new Date(value);
    },
  };
}
test("only configured owner accesses schools, payments, issuance and reports", async () => {
  const f = await fixture();
  for (const actor of [
    { _id: "other", role: "super_admin" },
    { _id: "owner", role: "school_admin" },
  ]) {
    await assert.rejects(
      f.service.schools({}, actor),
      /configured platform owner/,
    );
    await assert.rejects(
      f.service.confirmPayment(f.payment(), actor),
      /configured platform owner/,
    );
    await assert.rejects(
      f.service.issue(f.command(), actor),
      /configured platform owner/,
    );
    await assert.rejects(
      f.service.report(
        { from: "2026-12-01T00:00:00Z", to: "2027-01-01T00:00:00Z" },
        actor,
      ),
      /configured platform owner/,
    );
  }
  const list = await f.service.schools(
    { search: f.school.schoolCode },
    f.owner,
  );
  assert.equal(list.total, 1);
  assert.equal(list.schools[0].schoolCode, f.school.schoolCode);
  assert.equal(list.schools[0].licenseStatus.state, "unlicensed");
});
test("manual confirmation is immutable and idempotent; issuance atomically allocates a matching payment", async () => {
  const f = await fixture(),
    payment = await f.service.confirmPayment(f.payment(), f.owner);
  assert.equal(
    (await f.service.confirmPayment(f.payment(), f.owner))._id,
    payment._id,
  );
  assert.equal(await f.db.collection("_licensePayments").countDocuments(), 1);
  await assert.rejects(
    f.service.confirmPayment(f.payment({ amountMinor: 9999 }), f.owner),
    /different details/,
  );
  await assert.rejects(
    f.service.confirmPayment(
      f.payment({ reference: "future", paidAt: "2027-01-01T00:00:00Z" }),
      f.owner,
    ),
    /future/,
  );
  await assert.rejects(
    f.service.issue(f.command(), f.owner),
    /Confirm the manual payment/,
  );
  await assert.rejects(
    f.service.issue(
      f.command({ schoolCode: f.other.schoolCode, paymentId: payment._id }),
      f.owner,
    ),
    /matching this school/,
  );
  const command = f.command({ paymentId: payment._id });
  command.license.schoolName = "Untrusted name";
  command.license.schoolCode = f.other.schoolCode;
  const issued = await f.service.issue(command, f.owner);
  assert.equal(issued.payload.schoolCode, f.school.schoolCode);
  assert.equal(issued.payload.schoolName, f.school.name);
  assert.deepEqual(
    verifyLicense(issued.token, f.config.LICENSE_PUBLIC_KEY),
    issued.payload,
  );
  assert.equal((await f.service.issue(command, f.owner)).token, issued.token);
  assert.equal(await f.db.collection("_licenseIssued").countDocuments(), 1);
  await assert.rejects(
    f.service.issue(
      { ...command, license: { ...command.license, term: "Changed term" } },
      f.owner,
    ),
    /different details/,
  );
  await assert.rejects(
    f.service.issue(f.command({ paymentId: payment._id }), f.owner),
    /unused confirmed payment/,
  );
  const report = await f.service.report(
    { from: "2026-12-01T00:00:00Z", to: "2027-01-01T00:00:00Z" },
    f.owner,
  );
  assert.equal(report.currencies[0].confirmedMinor, 10000);
  assert.equal(report.currencies[0].allocatedMinor, 10000);
});
test("failed signing rolls back allocation and ledger writes; invalid prices and currencies cannot allocate", async () => {
  const f = await fixture();
  const p = await f.service.confirmPayment(
    f.payment({ amountMinor: 9000 }),
    f.owner,
  );
  await assert.rejects(
    f.service.issue(f.command({ paymentId: p._id }), f.owner),
    /matching this school/,
  );
  const q = await f.service.confirmPayment(
    f.payment({ reference: "USD-001", currency: "USD" }),
    f.owner,
  );
  await assert.rejects(
    f.service.issue(f.command({ paymentId: q._id }), f.owner),
    /matching this school/,
  );
  const good = await f.service.confirmPayment(
    f.payment({ reference: "BANK-OK" }),
    f.owner,
  );
  f.config.LICENSE_PRIVATE_KEY = "invalid";
  await assert.rejects(
    f.service.issue(f.command({ paymentId: good._id }), f.owner),
  );
  assert.equal(
    (await f.db.collection("_licensePayments").findOne({ _id: good._id }))
      .licenseId,
    null,
  );
  assert.equal(await f.db.collection("_licenseIssuer").countDocuments(), 0);
  assert.equal(await f.db.collection("_licenseCommands").countDocuments(), 0);
});
test("trials, expiry and renewal retain permanent school identity and existing grace rules", async () => {
  const f = await fixture(),
    command = f.command();
  command.license.kind = "trial";
  const result = await f.service.issue(command, f.owner);
  assert.equal(
    +new Date(result.payload.expiresAt) - +new Date(result.payload.startsAt),
    7 * DAY,
  );
  assert.equal(result.payload.amountMinor, 0);
  await assert.rejects(
    f.service.issue({ ...command, requestId: randomUUID() }, f.owner),
    /already has a license/,
  );
  f.setNow("2026-12-10T08:00:00Z");
  assert.equal(
    (await f.service.schools({ search: f.school.schoolCode }, f.owner))
      .schools[0].licenseStatus.state,
    "grace",
  );
  f.setNow("2026-12-17T08:00:00Z");
  assert.equal(
    (await f.service.schools({ search: f.school.schoolCode }, f.owner))
      .schools[0].licenseStatus.state,
    "expired",
  );
  const p = await f.service.confirmPayment(f.payment(), f.owner);
  const renewal = f.command({ paymentId: p._id });
  renewal.license.kind = "renewal";
  const renewed = await f.service.issue(renewal, f.owner);
  assert.equal(renewed.payload.schoolCode, f.school.schoolCode);
  assert.equal(renewed.payload.previousLicenseId, result.payload.licenseId);
  assert.equal(renewed.payload.serial, 2);
});
test("online codes are hashed, school/installation bound, expire, and reject superseded licenses; offline signatures still install", async () => {
  const f = await fixture(),
    trial = f.command();
  trial.license.kind = "trial";
  const issued = await f.service.issue(trial, f.owner),
    code = await f.service.activationCode(issued.payload.licenseId, f.owner);
  const stored = (
    await f.db.collection("_licenseActivation").find({}).toArray()
  )[0];
  assert.notEqual(stored._id, code.activationCode);
  assert.equal(JSON.stringify(stored).includes(code.activationCode), false);
  const packet = {
    schoolCode: f.school.schoolCode,
    installationId: f.config.LICENSE_INSTALLATION_ID,
    activationCode: code.activationCode,
  };
  assert.equal((await f.service.exchange(packet)).token, issued.token);
  await assert.rejects(
    f.service.exchange({ ...packet, schoolCode: f.other.schoolCode }),
    /invalid or expired/,
  );
  await assert.rejects(
    f.service.exchange({ ...packet, installationId: randomUUID() }),
    /invalid or expired/,
  );
  const verifier = new LicenseService(
    { ...f.config, LICENSE_MODE: "verifier", LICENSE_PRIVATE_KEY: undefined },
    { db: f.db, now: () => new Date("2026-12-03T08:00:00Z") },
  );
  assert.equal(
    (
      await verifier.install(
        (await f.service.exchange(packet)).token,
        f.school.schoolCode,
        { _id: "school-owner" },
      )
    ).state,
    "trial",
  );
  await assert.rejects(
    verifier.install(issued.token.slice(0, -1) + "!", f.school.schoolCode, {
      _id: "school-owner",
    }),
  );
  const p = await f.service.confirmPayment(f.payment(), f.owner),
    renewal = f.command({ paymentId: p._id });
  renewal.license.kind = "renewal";
  const renewed = await f.service.issue(renewal, f.owner);
  await assert.rejects(f.service.exchange(packet), /newer license/);
  const latest = await f.service.activationCode(
    renewed.payload.licenseId,
    f.owner,
  );
  f.setNow("2026-12-10T08:00:00Z");
  await assert.rejects(
    f.service.exchange({ ...packet, activationCode: latest.activationCode }),
    /invalid or expired/,
  );
  assert.equal(
    licenseWriteExempt({
      method: "POST",
      originalUrl: "/api/licenses/activate",
    }),
    true,
  );
});
test("revenue separates currencies, uses WAT month boundaries, excludes trials and counts only confirmed money", () => {
  const range = { from: "2026-11-30T23:00:00Z", to: "2026-12-31T23:00:00Z" },
    payments = [
      {
        currency: "NGN",
        amountMinor: 12000,
        paidAt: range.from,
        licenseId: "a",
      },
      {
        currency: "USD",
        amountMinor: 500,
        paidAt: "2026-12-01T00:00:00Z",
        licenseId: null,
      },
      { currency: "NGN", amountMinor: 999, paidAt: range.to },
    ];
  const report = revenueReport(
    payments,
    [],
    range,
    new Date("2026-12-03T00:00:00Z"),
  );
  assert.deepEqual(report.currencies, [
    {
      currency: "NGN",
      confirmedMinor: 12000,
      allocatedMinor: 12000,
      unallocatedMinor: 0,
      count: 1,
    },
    {
      currency: "USD",
      confirmedMinor: 500,
      allocatedMinor: 0,
      unallocatedMinor: 500,
      count: 1,
    },
  ]);
  assert.equal(report.months[0].month, "2026-12");
  assert.throws(() => reportInput.parse({ from: range.to, to: range.from }));
});
test("Owner Console and online/offline activation JSX parse without a build", async () => {
  const { transform } = await import("esbuild");
  for (const file of ["OwnerConsole.jsx", "Licenses.jsx"])
    await transform(
      await fs.readFile(
        new URL("../../frontend/src/pages/" + file, import.meta.url),
        "utf8",
      ),
      { loader: "jsx" },
    );
});
import request from "supertest";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";
import { createApp } from "../src/app.js";
import { User } from "../src/models/User.js";
import { School } from "../src/models/School.js";
test("HTTP console is private, password protected, and supports online activation and owner-only downloads", async (t) => {
  const f = await fixture(),
    password = "Owner-focused-password-2026!";
  Object.assign(f.config, {
    JWT_SECRET: "owner-console-focused-secret-32-characters",
    FRONTEND_ORIGIN: "http://localhost:5173",
    NODE_ENV: "test",
  });
  let user = {
    ...f.owner,
    isActive: true,
    sessionVersion: 0,
    passwordHash: await bcrypt.hash(password, 4),
  };
  t.mock.method(User, "findById", () => ({ select: async () => user }));
  t.mock.method(School, "findById", async () => ({
    ...f.school,
    backupOwnerId: "school-owner",
  }));
  const app = createApp(f.config, { licenses: f.licenses });
  const cookie = () =>
    `dev_bigi_session=${jwt.sign({ version: 0 }, f.config.JWT_SECRET, { subject: String(user._id), issuer: "dev-bigi", audience: "dev-bigi-web" })}`;
  const call = (method, path, body) => {
    const client = request(app);
    return client[method]("/api/licenses" + path)
      .set("Cookie", cookie())
      .set("Origin", f.config.FRONTEND_ORIGIN)
      .send(body);
  };
  assert.equal(
    (await request(app).get("/api/licenses/owner/schools")).status,
    401,
  );
  user = { ...user, _id: "delegate" };
  assert.equal((await call("get", "/owner/schools")).status, 403);
  user = { ...user, _id: "owner" };
  user.mustChangePassword = true;
  assert.equal((await call("get", "/owner/schools")).status, 403);
  user.mustChangePassword = false;
  assert.equal((await call("get", "/owner/schools")).status, 200);
  assert.equal(
    (
      await call("post", "/owner/payments", {
        currentPassword: "incorrect",
        payment: f.payment(),
      })
    ).status,
    403,
  );
  const confirmed = await call("post", "/owner/payments", {
    currentPassword: password,
    payment: f.payment(),
  });
  assert.equal(confirmed.status, 201, JSON.stringify(confirmed.body));
  const command = f.command({ paymentId: confirmed.body.payment._id });
  const issued = await call("post", "/owner/issue", {
    currentPassword: password,
    request: command,
  });
  assert.equal(issued.status, 201, JSON.stringify(issued.body));
  const downloaded = await call(
    "get",
    `/owner/license/${issued.body.payload.licenseId}`,
  );
  assert.equal(downloaded.body.token, issued.body.token);
  const activation = await call("post", "/owner/activation-code", {
    currentPassword: password,
    licenseId: issued.body.payload.licenseId,
  });
  assert.equal(activation.status, 200, JSON.stringify(activation.body));
  const packet = {
    schoolCode: f.school.schoolCode,
    installationId: f.config.LICENSE_INSTALLATION_ID,
    activationCode: activation.body.activationCode,
  };
  const exchange = await request(app)
    .post("/api/licenses/activation/exchange")
    .send(packet);
  assert.equal(exchange.status, 200, JSON.stringify(exchange.body));
  assert.equal(exchange.body.token, issued.body.token);
  assert.equal(
    (
      await request(app)
        .post("/api/licenses/activation/exchange")
        .send({ ...packet, activationCode: "x".repeat(43) })
    ).status,
    403,
  );
  user = {
    ...user,
    _id: "school-owner",
    role: "school_admin",
    schoolId: f.school._id,
  };
  assert.equal(
    (await call("get", `/owner/license/${issued.body.payload.licenseId}`))
      .status,
    403,
  );
  const activated = await call("post", "/activate", {
    currentPassword: password,
    activationCode: packet.activationCode,
  });
  assert.equal(activated.status, 200, JSON.stringify(activated.body));
  assert.equal(activated.body.state, "active");
  user = { ...user, _id: "ordinary-admin" };
  assert.equal(
    (
      await call("post", "/activate", {
        currentPassword: password,
        activationCode: packet.activationCode,
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await request(app)
        .post("/api/licenses/owner/payments")
        .set("Cookie", cookie())
        .send({ currentPassword: password, payment: f.payment() })
    ).status,
    403,
  );
});
test("existing standalone issuance still wraps its own transaction and preserves signed payloads", async () => {
  const f = await fixture(),
    command = f.command();
  command.license.kind = "trial";
  const issued = await f.licenses.issue(
    {
      ...command.license,
      schoolCode: f.school.schoolCode,
      schoolName: f.school.name,
    },
    f.owner,
  );
  assert.equal(
    verifyLicense(issued.token, f.config.LICENSE_PUBLIC_KEY).schoolCode,
    f.school.schoolCode,
  );
  assert.equal(await f.db.collection("_licenseIssued").countDocuments(), 1);
});
test("external offline schools retain their existing permanent code for payment, issuance and activation", async () => {
  const f = await fixture(),
    external = {
      schoolCode: newSchoolCode(),
      name: "Offline School",
      city: "Ibadan",
      installationId: randomUUID(),
    };
  await assert.rejects(
    f.service.registerExternal(external, {
      _id: "delegate",
      role: "super_admin",
    }),
    /configured platform owner/,
  );
  const row = await f.service.registerExternal(external, f.owner);
  assert.equal(row.schoolCode, external.schoolCode);
  assert.equal(
    (await f.service.registerExternal(external, f.owner)).schoolCode,
    external.schoolCode,
  );
  assert.equal(await f.db.collection("_licenseSchools").countDocuments(), 1);
  await assert.rejects(
    f.service.registerExternal(
      { ...external, name: "Changed identity" },
      f.owner,
    ),
    /different details/,
  );
  await assert.rejects(
    f.service.registerExternal(
      { ...external, schoolCode: f.school.schoolCode },
      f.owner,
    ),
    /already registered locally/,
  );
  const directory = await f.service.schools(
    { source: "external", search: external.schoolCode },
    f.owner,
  );
  assert.equal(directory.total, 1);
  assert.equal(directory.schools[0].installationId, external.installationId);
  const payment = await f.service.confirmPayment(
      f.payment({ schoolCode: external.schoolCode }),
      f.owner,
    ),
    command = f.command({
      schoolCode: external.schoolCode,
      paymentId: payment._id,
    });
  command.license.installationId = external.installationId;
  const issued = await f.service.issue(command, f.owner);
  assert.equal(issued.payload.schoolCode, external.schoolCode);
  assert.equal(issued.payload.schoolName, external.name);
  const code = await f.service.activationCode(
    issued.payload.licenseId,
    f.owner,
  );
  assert.equal(
    (
      await f.service.exchange({
        schoolCode: external.schoolCode,
        installationId: external.installationId,
        activationCode: code.activationCode,
      })
    ).token,
    issued.token,
  );
  assert.equal(await f.db.collection("schools").countDocuments(), 2);
});
test("remote online activation sends only bound identifiers and verifies the signed response locally", async () => {
  const f = await fixture(),
    trial = f.command();
  trial.license.kind = "trial";
  const issued = await f.service.issue(trial, f.owner),
    code = await f.service.activationCode(issued.payload.licenseId, f.owner);
  const verifier = new LicenseService(
      {
        ...f.config,
        LICENSE_MODE: "verifier",
        LICENSE_PRIVATE_KEY: undefined,
        LICENSE_ACTIVATION_URL: "https://issuer.example.com",
      },
      { db: f.db, now: () => new Date("2026-12-03T08:00:00Z") },
    ),
    service = new OwnerConsoleService(verifier);
  const school = { ...f.school, backupOwnerId: "school-owner" },
    actor = { _id: "school-owner", role: "school_admin" };
  let calls = 0;
  const send = async (origin, path, packet, options) => {
    calls++;
    assert.equal(origin, "https://issuer.example.com");
    assert.equal(path, "/api/licenses/activation/exchange");
    assert.deepEqual(Object.keys(packet).sort(), [
      "activationCode",
      "installationId",
      "schoolCode",
    ]);
    assert.equal(options.maxResponse, 16000);
    return f.service.exchange(packet);
  };
  assert.equal(
    (await service.activate(school, actor, code.activationCode, { send }))
      .state,
    "trial",
  );
  assert.equal(calls, 1);
  await assert.rejects(
    service.activate(
      school,
      { _id: "other", role: "school_admin" },
      code.activationCode,
      { send },
    ),
    /designated school owner/,
  );
  assert.equal(calls, 1);
  await assert.rejects(
    service.activate(school, actor, code.activationCode, {
      send: async () => ({ token: issued.token.slice(0, -1) + "!" }),
    }),
    /signature or format/,
  );
  await assert.rejects(
    service.activate(school, actor, code.activationCode, {
      send: async () => {
        throw Error("network unavailable");
      },
    }),
    /Online activation is unavailable/,
  );
  assert.equal((await verifier.status(f.school.schoolCode)).state, "trial");
});
