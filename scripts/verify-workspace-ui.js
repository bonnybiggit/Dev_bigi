// Focused source-mode browser checks. Synthetic API responses; no database or production build.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import express from "express";
import { createServer } from "vite";
const root = fileURLToPath(new URL("../", import.meta.url));
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const checks = [],
  errors = [],
  external = [];
const run = path.join(root, ".local", `workspace-ui-${Date.now()}`),
  profile = await fs.mkdtemp(
    path.join(os.tmpdir(), "bigischool-workspace-edge-"),
  );
await fs.mkdir(run, { recursive: true });
let vite,
  server,
  browser,
  socket,
  id = 0,
  role = "school_admin",
  writes = 0;
const pending = new Map();
const schoolId = "b".repeat(24),
  childId = "a".repeat(24);
let school = {
  name: "Offline Test School",
  address: "Retained street address",
  city: "Legacy Town",
  country: "Nigeria",
  state: "",
  lga: "",
  town: "",
  schoolType: "Primary",
  phone: "",
  email: "",
  logoUrl: "",
};
function check(condition, message) {
  assert(condition, message);
  checks.push(message);
  console.log("PASS " + message);
}
try {
  vite = await createServer({
    root: path.join(root, "frontend"),
    envDir: false,
    define: { "import.meta.env.VITE_API_URL": JSON.stringify("/api") },
    configFile: path.join(root, "frontend/vite.config.js"),
    server: { middlewareMode: true, hmr: false, watch: { ignored: ["**/*"] } },
    logLevel: "error",
  });
  const host = express();
  host.use(express.json());
  host.use("/api", (req, res) => {
    if (req.path === "/auth/me")
      return res.json({
        user: {
          id: "c".repeat(24),
          name:
            role === "school_admin" ? "Amina Administrator" : `${role} User`,
          role,
          schoolId,
          mustChangePassword: false,
        },
        school,
      });
    if (req.path === "/cloud-sync/info") return res.json({ readOnly: false });
    if (req.path === "/licenses/status")
      return res.json({
        state: "grace",
        readOnly: false,
        graceEndsAt: "2027-01-01T00:00:00Z",
        reminder: "Renew your school subscription before grace ends.",
      });
    if (req.path.endsWith("/announcements/summary"))
      return res.json({ latest: [], unread: 0, total: 0 });
    if (req.path === "/parent/children")
      return res.json({
        children: [{ _id: childId, firstName: "Verified", lastName: "Child" }],
      });
    if (req.path === "/school/profile") {
      if (req.method === "PUT") {
        school = { ...school, ...req.body };
        writes++;
      }
      return res.json({ profile: school });
    }
    return res
      .status(404)
      .json({ message: "No synthetic fixture for this endpoint." });
  });
  host.use(vite.middlewares);
  server = await new Promise((resolve) => {
    const s = host.listen(0, "127.0.0.1", () => resolve(s));
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = spawn(
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--remote-debugging-port=0",
      "--remote-debugging-address=127.0.0.1",
      `--user-data-dir=${profile}`,
      "about:blank",
    ],
    { windowsHide: true, stdio: "ignore" },
  );
  let port;
  for (let n = 0; n < 200; n++) {
    try {
      port = (
        await fs.readFile(path.join(profile, "DevToolsActivePort"), "utf8")
      ).split("\n")[0];
      break;
    } catch {
      await pause(100);
    }
  }
  assert(port, "Headless Edge did not start");
  const pages = await (
    await fetch(`http://127.0.0.1:${port}/json/list`)
  ).json();
  socket = new WebSocket(
    pages.find((p) => p.type === "page").webSocketDebuggerUrl,
  );
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  socket.onmessage = ({ data }) => {
    const r = JSON.parse(data);
    if (r.method === "Runtime.exceptionThrown")
      errors.push(
        r.params.exceptionDetails.exception?.description ||
          r.params.exceptionDetails.text,
      );
    if (
      r.method === "Network.requestWillBeSent" &&
      /^https?:/.test(r.params.request.url) &&
      !r.params.request.url.startsWith(origin + "/")
    )
      external.push(r.params.request.url);
    const p = pending.get(r.id);
    if (p) {
      pending.delete(r.id);
      clearTimeout(p.timer);
      r.error ? p.reject(Error(r.error.message)) : p.resolve(r.result);
    }
  };
  const call = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const key = ++id,
        timer = setTimeout(() => {
          pending.delete(key);
          reject(Error("Browser timeout: " + method));
        }, 20000);
      pending.set(key, { resolve, reject, timer });
      socket.send(JSON.stringify({ id: key, method, params }));
    });
  const evaluate = async (expression) => {
    const r = await call("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (r.exceptionDetails)
      throw Error(
        r.exceptionDetails.exception?.description || r.exceptionDetails.text,
      );
    return r.result.value;
  };
  const until = async (expression) => {
    for (let n = 0; n < 200; n++) {
      if (await evaluate("Boolean(" + expression + ")")) return;
      await pause(100);
    }
    throw Error(
      "UI timeout: " +
        expression +
        "\n" +
        (await evaluate("document.body.innerText.slice(-2200)")),
    );
  };
  const navigate = async (route) => {
    await evaluate("window.__workspaceNavigating = true");
    await call("Page.navigate", { url: origin + route });
    await until(
      "window.__workspaceNavigating !== true && document.querySelector('.workspace-shell') && document.readyState==='complete'",
    );
  };
  const set = async (selector, value) =>
    evaluate(
      `(()=>{const el=document.querySelector(${JSON.stringify(selector)}); if(!el)throw Error('Missing field '+${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(el instanceof HTMLSelectElement?HTMLSelectElement.prototype:HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));})()`,
    );
  const click = (label) =>
    evaluate(
      `[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)}).click()`,
    );
  await call("Runtime.enable");
  await call("Page.enable");
  await call("Network.enable");
  await call("Emulation.setTimezoneOverride", {
    timezoneId: "America/Los_Angeles",
  });
  await call("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 1050,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await navigate("/school/modules");
  await until("document.querySelectorAll('.module-card').length>20");
  check(
    await evaluate(
      "document.querySelector('.workspace-welcome').textContent.includes('Amina')",
    ),
    "personalized greeting renders with retained school branding",
  );
  await until(
    "document.querySelector('.license-pill')?.textContent.includes('grace')",
  );
  check(
    await evaluate(
      "document.querySelector('.brand').textContent.includes('Offline Test School') && document.querySelector('.license-pill').textContent.includes('grace')",
    ),
    "school identity and current license status remain visible",
  );
  check(
    await evaluate(
      "document.querySelector('.wat-clock strong').textContent.replace(/WAT/,'').trim()===new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Lagos',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(new Date(document.querySelector('.wat-clock').dateTime)) && Math.abs(Date.now()-new Date(document.querySelector('.wat-clock').dateTime).getTime())<2000",
    ),
    "clock uses WAT even when browser timezone is Los Angeles",
  );
  await call("Page.captureScreenshot", { format: "png" }).then((r) =>
    fs.writeFile(
      path.join(run, "modules-grid.png"),
      Buffer.from(r.data, "base64"),
    ),
  );
  const clock = await evaluate(
    "document.querySelector('.wat-clock').textContent",
  );
  await pause(1200);
  check(
    clock !==
      (await evaluate("document.querySelector('.wat-clock').textContent")),
    "clock updates live",
  );
  await evaluate(
    "document.querySelector('[aria-label=\"List view\"]').click()",
  );
  await until("document.querySelector('.module-cards.list')");
  await navigate("/school/modules");
  await until("document.querySelector('.module-cards.list')");
  check(true, "list preference survives navigation/reload");
  await set('[aria-label="Find a module"]', "backup");
  await until("document.querySelectorAll('.module-card').length===1");
  check(true, "module search filters grouped navigation");
  await set('[aria-label="Find a module"]', "");
  await evaluate("document.querySelector('.theme-control[aria-pressed=false]')?.click()");
  await until("document.documentElement.dataset.theme==='dark'");
  await navigate("/school/modules");
  await until("document.documentElement.dataset.theme==='dark'");
  check(true, "dark theme persists through reload");
  await call("Page.captureScreenshot", { format: "png" }).then((r) =>
    fs.writeFile(
      path.join(run, "modules-dark.png"),
      Buffer.from(r.data, "base64"),
    ),
  );
  await evaluate("localStorage.setItem('bigischool.theme','system'); window.dispatchEvent(new StorageEvent('storage',{key:'bigischool.theme'}));");
  await call("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value: "light" }],
  });
  await until("document.documentElement.dataset.theme==='light'");
  await call("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value: "dark" }],
  });
  await until("document.documentElement.dataset.theme==='dark'");
  check(true, "system theme responds to OS preference changes");
  await evaluate("document.querySelector('.theme-control[aria-pressed=true]')?.click()");
  await until("document.documentElement.dataset.theme==='light'");
  await call("Page.captureScreenshot", { format: "png" }).then((r) =>
    fs.writeFile(
      path.join(run, "modules-desktop.png"),
      Buffer.from(r.data, "base64"),
    ),
  );
  await evaluate(
    "[...document.querySelectorAll('a.module-card')].find(a=>a.textContent.includes('School profile')).click()",
  );
  await until("document.querySelector('.location-fields select[name=state]')");
  check(
    await evaluate(
      "document.querySelector('input[name=city]').value==='Legacy Town' && document.querySelector('input[name=country]').value==='Nigeria'",
    ),
    "existing address is retained and Nigeria is the default country",
  );
  check(
    await evaluate(
      "document.querySelector('select[name=state]').options.length===38",
    ),
    "all states and FCT are available offline",
  );
  await set('select[name="state"]', "Federal Capital Territory");
  await until("document.querySelector('select[name=lga]').options.length===7");
  check(true, "FCT exposes six dependent area councils");
  await set('select[name="state"]', "Lagos");
  await set('select[name="lga"]', "Ikeja");
  await until("document.querySelector('select[name=town]').options.length>1");
  const town = await evaluate(
    "document.querySelector('select[name=town]').options[1].value",
  );
  await set('select[name="town"]', town);
  await until(
    `document.querySelector('input[name=city]').value===${JSON.stringify(town)}`,
  );
  check(true, "LGA-dependent towns load offline and fill the editable city");
  await set('select[name="state"]', "Oyo");
  await until(
    "document.querySelector('select[name=lga]').value==='' && document.querySelector('select[name=town]').value===''",
  );
  check(true, "changing a parent selection clears dependent choices");
  await set('select[name="state"]', "Lagos");
  await set('select[name="lga"]', "Ikeja");
  await set('input[name="city"]', "Manually Entered Town");
  await click("Save profile");
  await until(
    "document.body.textContent.includes('School profile updated successfully')",
  );
  check(
    school.city === "Manually Entered Town" &&
      school.state === "Lagos" &&
      school.lga === "Ikeja",
    "manual town text and structured selections survive saving",
  );
  await evaluate(
    "window.__geoCalls=0;Object.defineProperty(navigator,'geolocation',{configurable:true,value:{getCurrentPosition(success){window.__geoCalls++;success({coords:{latitude:6.6,longitude:3.35}})}}})",
  );
  check(
    await evaluate(
      "[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Suggest my location').disabled && window.__geoCalls===0",
    ),
    "location detection is off before explicit consent",
  );
  await evaluate(
    "[...document.querySelectorAll('.location-consent input[type=checkbox]')][0].click()",
  );
  await click("Suggest my location");
  await until("document.querySelector('.location-suggestion')");
  check(
    await evaluate(
      "window.__geoCalls===1 && document.querySelector('input[name=city]').value==='Manually Entered Town'",
    ),
    "consented location produces only a reviewable suggestion without overwriting an address",
  );
  check(
    writes === 1 && !("latitude" in school) && !("longitude" in school),
    "coordinates are not persisted or submitted",
  );
  await evaluate("[...document.querySelectorAll('.location-fields .check-row')].find(l=>l.textContent.includes('Use manual location fields')).querySelector('input').click()");
  await set('input[name="manual-lga"]',"School retained district");
  await click("Save profile");
  await until("document.body.textContent.includes('School profile updated successfully')");
  check(school.locationMode === "manual" && school.lga === "School retained district", "explicit manual mode preserves free-form district text");
  await evaluate(
    "[...document.querySelectorAll('a')].find(a=>a.textContent.trim()==='Back to Modules').click()",
  );
  await until("document.querySelector('.modules-workspace')");
  check(true, "Back to Modules returns to the role's hub");
  for (const next of ["teacher", "student", "parent", "super_admin"]) {
    role = next;
    await navigate(next === "super_admin" ? "/modules" : `/${next}/modules`);
    await until("document.querySelector('.module-card')");
    const links = await evaluate(
      "[...document.querySelectorAll('a.module-card')].map(a=>a.getAttribute('href'))",
    );
    check(
      next === "super_admin"
        ? links.includes("/schools")
        : links.every(
            (p) => p.startsWith("/" + next + "/") || p === "/" + next,
          ),
      `${next} hub contains only role-specific module routes`,
    );
    if (next === "parent") {
      await set(".module-child select", childId);
      await until(
        `Boolean(document.querySelector('a[href="/parent/children/${childId}/results"]'))`,
      );
      check(
        true,
        "parent child modules appear only for the returned verified child",
      );
    }
  }
  role = "school_admin";
  await navigate("/school/modules");
  await until("document.querySelectorAll('.module-card').length>20");
  await call("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await pause(200);
  check(
    await evaluate("document.documentElement.scrollWidth<=window.innerWidth"),
    "module workspace fits a 390px screen",
  );
  await call("Page.captureScreenshot", { format: "png" }).then((r) =>
    fs.writeFile(
      path.join(run, "modules-mobile.png"),
      Buffer.from(r.data, "base64"),
    ),
  );
  check(errors.length === 0, "no browser runtime exceptions");
  check(
    external.length === 0,
    "workspace and geography use no external page requests",
  );
  await fs.writeFile(
    path.join(run, "result.json"),
    JSON.stringify(
      { checks, errors, external, productionBuild: false, syntheticApi: true },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: checks.length, evidence: run }));
} finally {
  if (socket?.readyState === WebSocket.OPEN) socket.close();
  for (const p of pending.values()) {
    clearTimeout(p.timer);
    p.reject(Error("Browser closed"));
  }
  if (browser && browser.exitCode === null) {
    browser.kill();
    await new Promise((resolve) => {
      browser.once("exit", resolve);
      setTimeout(resolve, 3000).unref();
    });
  }
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  if (vite) await vite.close();
  assert.equal(path.dirname(path.resolve(profile)), path.resolve(os.tmpdir()));
  assert(path.basename(profile).startsWith("bigischool-workspace-edge-"));
  await fs
    .rm(profile, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 200,
    })
    .catch(() => {});
}
