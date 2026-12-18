import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createHash } from "node:crypto";
import { registerWorker } from "../../frontend/src/lib/pwa.js";

const file = (path) =>
  fs.readFileSync(new URL("../../frontend/" + path, import.meta.url));
const origin = "https://school.example";
const paths = [180, 192, 512].map((n) => "/icons/bigischool-" + n + ".png");

test("manifest launches the unified page and references correctly sized PNG artwork", () => {
  const manifest = JSON.parse(file("public/manifest.webmanifest"));
  const html = file("index.html").toString();
  assert.match(html, /rel="manifest" href="\/manifest.webmanifest"/);
  assert(html.includes(paths[0]));
  assert.equal(manifest.name, "BigiSchool");
  assert.equal(manifest.short_name, manifest.name);
  for (const field of ["start_url", "id", "scope"])
    assert.equal(manifest[field], "/");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.theme_color, "#101e38");
  assert.deepEqual(
    manifest.icons.map((icon) => icon.src),
    paths.slice(1),
  );
  for (const [index, path] of paths.entries()) {
    const png = file("public" + path);
    assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    const size = [180, 192, 512][index];
    assert.equal(png.readUInt32BE(16), size);
    assert.equal(png.readUInt32BE(20), size);
    if (index) {
      assert.equal(manifest.icons[index - 1].type, "image/png");
      assert.equal(manifest.icons[index - 1].sizes, size + "x" + size);
    }
  }
});

test("worker registration skips desktop and insecure origins, refreshes without forcing reload", async (t) => {
  let focus,
    updates = 0,
    registrations = 0;
  const browser = {
    isSecureContext: false,
    addEventListener: (name, fn) => {
      if (name === "focus") focus = fn;
    },
    navigator: {
      serviceWorker: {
        register: async (url, options) => {
          registrations++;
          assert.equal(url, "/sw.js");
          assert.deepEqual(options, { scope: "/", updateViaCache: "none" });
          return {
            update: async () => {
              updates++;
            },
          };
        },
      },
    },
  };
  await registerWorker(browser);
  await registerWorker({
    ...browser,
    isSecureContext: true,
    desktopPreview: {},
  });
  assert.equal(registrations, 0);
  let time = 0;
  t.mock.method(Date, "now", () => time);
  browser.isSecureContext = true;
  await registerWorker(browser);
  assert.equal(registrations, 1);
  focus();
  assert.equal(updates, 0);
  time += 3600000;
  focus();
  focus();
  assert.equal(updates, 1);
  browser.navigator.serviceWorker.register = async () => {
    throw Error("offline");
  };
  await registerWorker(browser);
});

test("only integrity-checked anonymous icon downloads enter the worker cache", async () => {
  const events = {},
    removed = [];
  let current, requests;
  const caches = {
    open: async (name) => {
      current = name;
      return {
        addAll: async (items) => {
          requests = Array.from(items);
        },
      };
    },
    keys: async () => [current, "bigischool-public-icons-old", "another-app"],
    delete: async (name) => removed.push(name),
    match: async (url, options) =>
      options.cacheName === current && url === origin + paths[1]
        ? "icon"
        : undefined,
  };
  vm.runInNewContext(file("public/sw.js").toString(), {
    self: {
      location: { origin },
      addEventListener: (name, handler) => {
        events[name] = handler;
      },
    },
    caches,
    URL,
    Request: class extends Request {
      constructor(path, opts) {
        super(new URL(path, origin), opts);
      }
    },
  });
  for (const name of ["install", "activate"]) {
    let pending;
    events[name]({
      waitUntil: (promise) => {
        pending = promise;
      },
    });
    await pending;
  }
  assert.deepEqual(removed, ["bigischool-public-icons-old"]);
  assert.deepEqual(
    requests.map((r) => r.url),
    paths.map((path) => origin + path),
  );
  for (const [i, r] of requests.entries()) {
    assert.equal(r.credentials, "omit");
    assert.equal(r.redirect, "error");
    assert.equal(r.cache, "no-store");
    assert.equal(
      r.integrity,
      "sha256-" +
        createHash("sha256")
          .update(file("public" + paths[i]))
          .digest("base64"),
    );
  }
  function intercept(path, override = {}) {
    let response;
    events.fetch({
      request: {
        url: new URL(path, origin).href,
        method: "GET",
        headers: new Headers(),
        destination: "image",
        ...override,
      },
      respondWith: (r) => {
        response = r;
      },
    });
    return response;
  }
  for (const path of [
    "/",
    "/login",
    "/register",
    "/help",
    "/terms",
    "/contact",
    "/api/auth/me",
    "/api/students",
    "/api/branding/schools/example/logo",
    "/api/registration",
    "/school/modules",
    "/assets/main.js",
    paths[1] + "?token=private",
    "https://elsewhere.example" + paths[1],
  ]) {
    assert.equal(intercept(path), undefined);
  }
  for (const role of ["school", "teacher", "parent", "student"])
    assert.equal(
      intercept("/api/auth/" + role + "-login", { method: "POST" }),
      undefined,
    );
  for (const override of [
    { method: "POST" },
    { destination: "document" },
    { headers: new Headers({ Authorization: "Bearer mock" }) },
  ]) {
    assert.equal(intercept(paths[1], override), undefined);
  }
  assert.equal(await intercept(paths[1]), "icon");
});
