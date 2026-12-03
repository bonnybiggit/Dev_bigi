import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { searchRecords } from "../src/services/globalSearch.js";
import { searchModules } from "../../frontend/src/lib/globalSearch.js";
const matches = (row, filter) =>
  Object.entries(filter).every(([key, value]) => {
    if (key === "$and") return value.every((item) => matches(row, item));
    if (key === "$or") return value.some((item) => matches(row, item));
    if (value && typeof value === "object") {
      if ("$in" in value) return value.$in.includes(row[key]);
      if ("$regex" in value)
        return new RegExp(value.$regex, value.$options).test(row[key] || "");
    }
    return row[key] === value;
  });
function fixture() {
  const data = {
    Student: [
      {
        _id: "s1",
        schoolId: "a",
        firstName: "Ada",
        lastName: "Bello",
        admissionNumber: "ADM-1",
        classId: "c1",
        sessionId: "year",
        arm: "A",
        status: "active",
      },
      {
        _id: "s2",
        schoolId: "a",
        firstName: "Ada",
        lastName: "Other",
        classId: "c2",
        status: "active",
      },
      {
        _id: "s3",
        schoolId: "b",
        firstName: "Ada",
        lastName: "Foreign",
        classId: "c1",
        status: "active",
      },
    ],
    Staff: [
      {
        _id: "t1",
        schoolId: "a",
        fullName: "Ada Teacher",
        employeeId: "EMP-1",
        category: "teaching",
      },
      {
        _id: "t2",
        schoolId: "a",
        fullName: "Ada Staff",
        employeeId: "EMP-2",
        category: "non_teaching",
      },
      {
        _id: "t3",
        schoolId: "b",
        fullName: "Ada Foreign",
        category: "teaching",
      },
    ],
    Guardian: [
      { _id: "g1", schoolId: "a", fullName: "Ada Parent" },
      { _id: "g2", schoolId: "b", fullName: "Ada Foreign" },
    ],
    StudentGuardian: [
      {
        schoolId: "a",
        guardianId: "g1",
        studentId: "s1",
        isActive: true,
        portalVerified: true,
      },
      {
        schoolId: "a",
        guardianId: "g1",
        studentId: "s2",
        isActive: true,
        portalVerified: false,
      },
    ],
    Payment: [
      {
        _id: "p1",
        schoolId: "a",
        studentId: "s1",
        reference: "REC-ADA-1",
        status: "posted",
      },
      {
        _id: "p2",
        schoolId: "a",
        studentId: "s2",
        reference: "REC-ADA-2",
        status: "posted",
      },
      {
        _id: "p3",
        schoolId: "b",
        studentId: "s1",
        reference: "REC-ADA-3",
        status: "posted",
      },
      {
        _id: "p4",
        schoolId: "a",
        studentId: "s1",
        reference: "REC-ADA-4",
        status: "reversed",
      },
    ],
  };
  const calls = [];
  const models = Object.fromEntries(
    Object.entries(data).map(([name, rows]) => [
      name,
      {
        find(filter) {
          calls.push({ name, filter });
          let limit = Infinity;
          const query = {
            select() {
              return query;
            },
            sort() {
              return query;
            },
            limit(n) {
              limit = n;
              return query;
            },
            async lean() {
              return rows.filter((row) => matches(row, filter)).slice(0, limit);
            },
          };
          return query;
        },
      },
    ]),
  );
  return { models, calls };
}
const req = (role, extra = {}) => ({
  user: { role, schoolId: "a", studentId: "s1" },
  school: { studentFinanceEnabled: false },
  teacher: { classIds: ["c1"] },
  guardian: { _id: "g1" },
  ...extra,
});
test("admin autocomplete stays tenant-scoped and opens each record type directly", async () => {
  const { models, calls } = fixture(),
    rows = await searchRecords(req("school_admin"), "Ada", models);
  assert.deepEqual(
    rows.map((row) => row.id),
    ["s1", "s2", "t1", "t2", "g1", "p1", "p2"],
  );
  assert.equal(
    rows.find((row) => row.id === "t1").path,
    "/school/staff?record=t1",
  );
  assert.equal(rows.find((row) => row.id === "t1").type, "Teacher");
  assert.equal(rows.find((row) => row.id === "t2").type, "Staff");
  assert.equal(
    rows.find((row) => row.id === "g1").path,
    "/school/guardians/g1",
  );
  assert.equal(
    rows.find((row) => row.id === "p1").path,
    "/school/finance/receipts/p1",
  );
  assert.ok(
    calls.every((call) =>
      JSON.stringify(call.filter).includes('"schoolId":"a"'),
    ),
  );
  assert.equal(
    (await searchRecords(req("school_admin"), "Ada Bello", models))[0].id,
    "s1",
  );
  assert.deepEqual(await searchRecords(req("school_admin"), ".*", models), []);
});
test("teachers search only assigned students in legacy and explicit assignment modes", async () => {
  const { models, calls } = fixture();
  assert.deepEqual(
    (await searchRecords(req("teacher"), "Ada", models)).map((row) => row.id),
    ["s1"],
  );
  const explicit = req("teacher", {
    teacherAccess: {
      current: [{ classId: "c1", sessionId: "year", arm: "B" }],
    },
  });
  assert.deepEqual(await searchRecords(explicit, "Ada", models), []);
  assert.ok(calls.every((call) => call.name === "Student"));
  assert.deepEqual(
    await searchRecords(
      req("teacher", { teacherAccess: { current: [] } }),
      "Ada",
      models,
    ),
    [],
  );
});
test("parents see verified active children and their posted receipts only", async () => {
  const { models } = fixture();
  const rows = await searchRecords(req("parent"), "Ada", models);
  assert.deepEqual(
    rows.map((row) => row.id),
    ["s1", "p1"],
  );
  assert.equal(rows[1].path, "/parent/children/s1/fees/receipts/p1");
  assert.deepEqual(
    await searchRecords(
      req("parent", { guardian: { _id: "unknown" } }),
      "Ada",
      models,
    ),
    [],
  );
});
test("student financial visibility, unknown roles, and platform directory restrictions fail closed", async () => {
  const { models } = fixture();
  assert.deepEqual(
    (await searchRecords(req("student"), "Ada", models)).map((row) => row.id),
    ["s1"],
  );
  assert.deepEqual(
    (
      await searchRecords(
        req("student", { school: { studentFinanceEnabled: true } }),
        "Ada",
        models,
      )
    ).map((row) => row.id),
    ["s1", "p1"],
  );
  assert.deepEqual(await searchRecords(req("super_admin"), "Ada", models), []);
  assert.deepEqual(await searchRecords(req("unknown"), "Ada", models), []);
});
test("modules search locally without network and respects role navigation", () => {
  assert.equal(
    searchModules("school_admin", "teachers")[0].path,
    "/school/staff",
  );
  assert.deepEqual(searchModules("student", "installation backups"), []);
  assert.equal(
    searchModules("teacher", "my students")[0].path,
    "/teacher/students",
  );
  assert.deepEqual(searchModules("unknown", "students"), []);
});
test("search component and staff deep-link JSX parse without a build", async () => {
  const { transform } = await import("esbuild");
  for (const file of [
    "components/GlobalSearch.jsx",
    "components/Layout.jsx",
    "pages/StaffManagement.jsx",
  ])
    await transform(
      await fs.readFile(
        new URL("../../frontend/src/" + file, import.meta.url),
        "utf8",
      ),
      { loader: "jsx" },
    );
});
import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import jwt from "jsonwebtoken";
import { User } from "../src/models/User.js";
import { School } from "../src/models/School.js";
import { searchRoutes } from "../src/routes/search.js";
test("API requires a current session and changed password, validates query, rejects tenant overrides", async (t) => {
  const config = { JWT_SECRET: "global-search-focused-secret-32-characters" };
  let user = {
    _id: "admin",
    role: "super_admin",
    isActive: true,
    sessionVersion: 0,
  };
  t.mock.method(User, "findById", () => ({ select: async () => user }));
  t.mock.method(School, "findById", async () => ({ status: "suspended" }));
  const app = express();
  app.use(cookieParser());
  app.use("/api/search", searchRoutes(config));
  app.use((error, _req, res, _next) =>
    res
      .status(error.name === "ZodError" ? 400 : 500)
      .json({ message: error.message }),
  );
  const cookie = (version) =>
    `dev_bigi_session=${jwt.sign({ version }, config.JWT_SECRET, { subject: "admin", issuer: "dev-bigi", audience: "dev-bigi-web" })}`;
  const get = (q) =>
    request(app).get("/api/search").set("Cookie", cookie(0)).query(q);
  assert.equal((await request(app).get("/api/search?q=Ada")).status, 401);
  assert.equal(
    (await request(app).get("/api/search?q=Ada").set("Cookie", cookie(1)))
      .status,
    401,
  );
  user.mustChangePassword = true;
  assert.equal((await get({ q: "Ada" })).status, 403);
  user.mustChangePassword = false;
  assert.equal((await get({ q: "a" })).status, 400);
  assert.equal((await get({ q: "x".repeat(81) })).status, 400);
  assert.equal((await get({ q: "Ada", schoolId: "other" })).status, 400);
  assert.deepEqual((await get({ q: "Ada" })).body, { results: [] });
  user = { ...user, role: "school_admin", schoolId: "a" };
  assert.equal((await get({ q: "Ada" })).status, 403);
});
