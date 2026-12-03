import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import request from "supertest";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { createApp } from "../src/app.js";
import { School } from "../src/models/School.js";
import { User } from "../src/models/User.js";
import {
  modulesFor,
  moduleHome,
  watParts,
  readPreference,
  savePreference,
} from "../../frontend/src/lib/workspace.js";
import {
  nigeria,
  locationChange,
  nearestCouncil,
  requestPosition,
} from "../../frontend/src/lib/geography.js";
import { dashboardPath } from "../../frontend/src/lib/navigation.js";
const root = fileURLToPath(new URL("../../", import.meta.url));
const config = {
  NODE_ENV: "test",
  JWT_SECRET: "workspace-focused-secret-at-least-32-characters",
  FRONTEND_ORIGIN: "http://localhost:5173",
};
let mongo, app, a, b, admin, neighbour;
const cookie = (user) =>
  `dev_bigi_session=${jwt.sign({ version: 0 }, config.JWT_SECRET, { subject: String(user._id), issuer: "dev-bigi", audience: "dev-bigi-web", expiresIn: "1h" })}`;
const send = (user, method, url, body) => {
  const client = request(app);
  return client[method](url)
    .set("Origin", config.FRONTEND_ORIGIN)
    .set("Cookie", cookie(user))
    .send(body);
};
before(
  async () => {
    mongo = await MongoMemoryReplSet.create({
      replSet: { count: 1 },
      instanceOpts: [{ launchTimeout: 60000 }],
    });
    await mongoose.connect(mongo.getUri("workspace_location_tests"));
    await Promise.all([School.init(), User.init()]);
    const creator = new mongoose.Types.ObjectId();
    a = await School.create({
      name: "Retained School",
      city: "Existing City",
      country: "Nigeria",
      schoolType: "Primary",
      createdBy: creator,
    });
    b = await School.create({
      name: "Neighbour School",
      city: "Abuja",
      country: "Nigeria",
      schoolType: "Primary",
      createdBy: creator,
    });
    admin = await User.create({
      name: "Amina Administrator",
      email: "workspace-a@test.local",
      passwordHash: "not used by this session fixture",
      role: "school_admin",
      schoolId: a._id,
    });
    neighbour = await User.create({
      name: "Neighbour",
      email: "workspace-b@test.local",
      passwordHash: "not used by this session fixture",
      role: "school_admin",
      schoolId: b._id,
    });
    app = createApp(config);
  },
  { timeout: 90000 },
);
after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
test("offline geography contains 36 states plus FCT, 774 unique councils, and valid state-dependent town files", async () => {
  assert.equal(nigeria.states.length, 37);
  assert.equal(
    nigeria.states.reduce((n, s) => n + s.lgas.length, 0),
    774,
  );
  assert.equal(
    nigeria.states.find((s) => s.name === "Federal Capital Territory").lgas
      .length,
    6,
  );
  assert.equal(nigeria.states.find((s) => s.name === "Lagos").lgas.length, 20);
  assert.equal(nigeria.states.find((s) => s.name === "Kano").lgas.length, 44);
  let count = 0;
  for (const state of nigeria.states) {
    assert.equal(
      new Set(state.lgas.map((l) => l.name)).size,
      state.lgas.length,
    );
    const towns = JSON.parse(
      await fs.readFile(
        path.join(root, `frontend/src/data/towns/${state.code}.json`),
        "utf8",
      ),
    );
    assert.deepEqual(
      Object.keys(towns).sort(),
      state.lgas.map((l) => l.name).sort(),
    );
    for (const lga of state.lgas) {
      assert.ok(
        Number.isFinite(lga.latitude) && Number.isFinite(lga.longitude),
      );
      assert.equal(new Set(towns[lga.name]).size, towns[lga.name].length);
      count += towns[lga.name].length;
    }
  }
  assert.equal(count, 47206);
});
test("module catalogue is role-specific, parent modules require a child context and mandatory password setup is retained", () => {
  assert.ok(
    modulesFor("school_admin").some((m) => m.path === "/school/backups"),
  );
  assert.ok(
    modulesFor("school_admin").some((m) => m.path === "/school/license"),
  );
  for (const role of ["teacher", "student", "parent"]) {
    assert.ok(
      modulesFor(role).every(
        (m) =>
          !m.path.startsWith("/school/") && !m.path.startsWith("/licenses"),
      ),
    );
    assert.equal(dashboardPath({ role }), moduleHome(role));
  }
  assert.equal(modulesFor("parent").length, 1);
  const child = String(a._id);
  assert.ok(
    modulesFor("parent", child).some(
      (m) => m.path === `/parent/children/${child}/results`,
    ),
  );
  assert.equal(modulesFor("unknown").length, 0);
  assert.equal(
    dashboardPath({ role: "student", mustChangePassword: true }),
    "/change-password",
  );
});
test("clock, calendar rollover and greetings use WAT regardless of host timezone", () => {
  const midnight = watParts(new Date("2026-12-31T23:00:00Z"));
  assert.equal(midnight.time, "00:00:00");
  assert.ok(midnight.date.includes("2027"));
  assert.equal(midnight.greeting, "Good morning");
  assert.equal(
    watParts(new Date("2026-12-02T12:00:00Z")).greeting,
    "Good afternoon",
  );
  assert.equal(
    watParts(new Date("2026-12-02T18:00:00Z")).greeting,
    "Good evening",
  );
});
test("preference storage is validated and gracefully handles denied browser storage", () => {
  const old = globalThis.localStorage,
    values = new Map();
  try {
    globalThis.localStorage = {
      getItem: (key) => values.get(key) || null,
      setItem: (key, value) => values.set(key, value),
    };
    savePreference("theme", "dark");
    assert.equal(
      readPreference("theme", "system", ["dark", "light", "system"]),
      "dark",
    );
    values.set("theme", "invalid");
    assert.equal(
      readPreference("theme", "system", ["dark", "light", "system"]),
      "system",
    );
    globalThis.localStorage = {
      getItem() {
        throw Error("denied");
      },
      setItem() {
        throw Error("denied");
      },
    };
    assert.equal(readPreference("theme", "system", ["dark"]), "system");
    assert.doesNotThrow(() => savePreference("theme", "dark"));
  } finally {
    if (old === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = old;
  }
});
test("location cascades reset descendants while preserving manually entered addresses; detection requires consent", async () => {
  const old = {
    country: "Nigeria",
    state: "Lagos",
    lga: "Ikeja",
    town: "Ikeja",
    city: "Retained city",
    address: "Original road",
  };
  assert.deepEqual(locationChange(old, "state", "Oyo"), {
    ...old,
    state: "Oyo",
    lga: "",
    town: "",
  });
  assert.equal(old.state, "Lagos");
  assert.equal(locationChange(old, "lga", "Agege").town, "");
  assert.equal(locationChange(old, "country", "Ghana").state, "");
  let calls = 0;
  const geo = {
    getCurrentPosition(success, _error, options) {
      calls++;
      assert.equal(options.maximumAge, 0);
      success({ coords: { latitude: 6.6, longitude: 3.3 } });
    },
  };
  await assert.rejects(requestPosition(false, geo), /consent/);
  assert.equal(calls, 0);
  await requestPosition(true, geo);
  assert.equal(calls, 1);
  assert.equal(nearestCouncil(51, -0.1), null);
  const lga = nigeria.states[0].lgas[0];
  assert.ok(nearestCouncil(lga.latitude, lga.longitude).distanceKm < 0.001);
});
test("school locations persist through the authorized profile route without rewriting legacy values or neighbouring schools", async () => {
  const original = (await send(admin, "get", "/api/school/profile")).body
    .profile;
  assert.equal(original.city, "Existing City");
  assert.equal(original.state, "");
  const input = {
    ...original,
    locationMode: "structured",
    state: "Lagos",
    lga: "Ikeja",
    town: "Ikeja",
    city: "Ikeja",
  };
  const saved = await send(admin, "put", "/api/school/profile", input);
  assert.equal(saved.status, 200);
  assert.equal(saved.body.profile.lga, "Ikeja");
  const foreign = (await send(neighbour, "get", "/api/school/profile")).body
    .profile;
  assert.equal(foreign.state, "");
  assert.equal(foreign.city, "Abuja");
  assert.equal(
    (
      await send(admin, "put", "/api/school/profile", {
        ...input,
        lga: "Ibadan North",
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await send(admin, "put", "/api/school/profile", {
        ...input,
        schoolId: b.id,
      })
    ).status,
    400,
  );
  const {
    state: _state,
    lga: _lga,
    town: _town,
    locationMode: _mode,
    ...legacy
  } = input;
  const legacySave = await send(admin, "put", "/api/school/profile", legacy);
  assert.equal(legacySave.status, 200);
  assert.equal(legacySave.body.profile.state, "Lagos");
  const international = await send(admin, "put", "/api/school/profile", {
    ...original,
    country: "Ghana",
    city: "Accra",
    state: "Greater Accra",
    lga: "",
    town: "",
  });
  assert.equal(international.status, 200);
  const manual = await send(admin, "put", "/api/school/profile", {
    ...input,
    locationMode: "manual",
    lga: "School's retained local district",
  });
  assert.equal(manual.status, 200);
  assert.equal(manual.body.profile.lga, "School's retained local district");
});
