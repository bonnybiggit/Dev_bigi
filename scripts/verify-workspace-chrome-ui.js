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
const run = path.join(root, ".local", `workspace-chrome-ui-${Date.now()}`),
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
  _writes = 0;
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
    if (req.path === "/health") return res.json({ status: "ok" });
    if (req.path === "/auth/me")
      return res.json({
        user: {
          id: "c".repeat(24),
          name: role === "school_admin" ? "Dr. Amina Bello" : `${role} User`,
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
        _writes++;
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
    await evaluate("window.__chromeNavigating=true");
    await call("Page.navigate", { url: origin + route });
    await until(
      "window.__chromeNavigating!==true && document.querySelector('.workspace-shell') && document.readyState==='complete'",
    );
  };
  const set = async (selector, value) =>
    evaluate(
      `(()=>{const el=document.querySelector(${JSON.stringify(selector)}); if(!el)throw Error('Missing field '+${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(el instanceof HTMLSelectElement?HTMLSelectElement.prototype:HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));})()`,
    );
  const _click = (label) =>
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
    height: 800,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await call("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value: "dark" }],
  });
  await navigate("/school/modules");
  await until("document.querySelectorAll('.module-card').length>20");
  check(
    await evaluate(
      "document.querySelector('.workspace-welcome h1').textContent.includes('Dr. Amina Bello')",
    ),
    "greeting shows actual full account name including title",
  );
  check(
    await evaluate(
      "document.querySelector('.theme-control').tagName==='BUTTON' && !document.querySelector('.theme-control select')",
    ),
    "sun/moon button replaces theme dropdown",
  );
  await until(
    "document.documentElement.dataset.theme==='dark' && document.querySelector('.theme-control[aria-label=\"Switch to light theme\"] svg.lucide-sun')",
  );
  check(true, "initial system dark preference shows the sun action");
  await evaluate("document.querySelector('.theme-control').click()");
  await until(
    "document.documentElement.dataset.theme==='light' && localStorage.getItem('bigischool.theme')==='light'",
  );
  await navigate("/school/modules");
  await until(
    "document.querySelector('.theme-control[aria-label=\"Switch to dark theme\"] svg.lucide-moon')",
  );
  check(
    await evaluate("document.documentElement.dataset.theme==='light'"),
    "explicit theme survives page reload and overrides system dark preference",
  );
  await evaluate("document.querySelector('.theme-control').focus()");
  await call("Input.dispatchKeyEvent", {
    type: "keyDown",
    text: "\r",
    unmodifiedText: "\r",
    key: "Enter",
    code: "Enter",
    windowsVirtualKeyCode: 13,
  });
  await call("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Enter",
    code: "Enter",
    windowsVirtualKeyCode: 13,
  });
  await until(
    "document.documentElement.dataset.theme==='dark' && localStorage.getItem('bigischool.theme')==='dark'",
  );
  check(true, "keyboard activation toggles and saves dark theme");
  await evaluate(
    "localStorage.setItem('bigischool.theme','system');window.dispatchEvent(new StorageEvent('storage',{key:'bigischool.theme'}))",
  );
  await call("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value: "light" }],
  });
  await until(
    "document.documentElement.dataset.theme==='light' && document.querySelector('.theme-control[aria-pressed=false]')",
  );
  await call("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value: "dark" }],
  });
  await until(
    "document.documentElement.dataset.theme==='dark' && document.querySelector('.theme-control[aria-pressed=true]')",
  );
  check(
    true,
    "saved system preference and cross-tab preference updates remain supported",
  );
  check(
    await evaluate(
      "(()=>{const content=document.querySelector('.workspace-content'),bar=document.querySelector('.topbar'),sidebar=document.querySelector('.sidebar');window.chromeRects={bar:bar.getBoundingClientRect().top,sidebar:sidebar.getBoundingClientRect().top};content.scrollTop=500;return content.scrollTop>0&&bar.getBoundingClientRect().top===window.chromeRects.bar&&sidebar.getBoundingClientRect().top===window.chromeRects.sidebar&&window.scrollY===0;})()",
    ),
    "desktop page content scrolls while navbar, sidebar and document stay stationary",
  );
  check(
    await evaluate(
      "(()=>{document.querySelectorAll('.sidebar details').forEach(el=>el.open=true);const sidebar=document.querySelector('.sidebar'),content=document.querySelector('.workspace-content'),before=content.scrollTop;sidebar.scrollTop=250;return sidebar.scrollTop>0&&content.scrollTop===before&&document.querySelector('.topbar').getBoundingClientRect().top===window.chromeRects.bar;})()",
    ),
    "sidebar has independent scrolling without moving page content or navbar",
  );
  await set('[aria-label="Find a module"]', "backup");
  await until("document.querySelectorAll('.module-card').length===1");
  check(
    true,
    "existing module filtering works inside the independent content scroller",
  );
  await set('[aria-label="Find a module"]', "");
  await call("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await until("document.querySelector('#workspace-navigation').inert===true");
  check(
    await evaluate(
      "document.documentElement.scrollWidth<=window.innerWidth && document.querySelector('.mobile-toggle').getAttribute('aria-expanded')==='false'",
    ),
    "390px layout fits the screen and closed mobile navigation is inert",
  );
  await evaluate("document.querySelector('.mobile-toggle').click()");
  await until(
    "document.querySelector('.sidebar.is-open') && document.activeElement===document.querySelector('.mobile-close')",
  );
  check(
    await evaluate(
      "document.querySelector('.main-shell').inert && document.querySelector('#workspace-navigation').getAttribute('aria-modal')==='true'",
    ),
    "mobile drawer receives focus and disables background navigation",
  );
  await evaluate(
    "[...document.querySelectorAll('.sidebar a[href],.sidebar button:not([disabled]),.sidebar summary')].filter(el=>el.getClientRects().length).at(-1).focus()",
  );
  await call("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "Tab",
    code: "Tab",
    windowsVirtualKeyCode: 9,
  });
  await call("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Tab",
    code: "Tab",
    windowsVirtualKeyCode: 9,
  });
  check(
    await evaluate(
      "document.activeElement===document.querySelector('.mobile-close')",
    ),
    "keyboard focus remains inside the open mobile drawer",
  );
  await call("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "Escape",
    code: "Escape",
    windowsVirtualKeyCode: 27,
  });
  await until(
    "!document.querySelector('.sidebar.is-open') && document.activeElement===document.querySelector('.mobile-toggle')",
  );
  check(
    true,
    "Escape closes mobile navigation and restores focus to its toggle",
  );
  await evaluate("document.querySelector('.mobile-toggle').click()");
  await until("document.querySelector('.sidebar-scrim')");
  await evaluate("document.querySelector('.sidebar-scrim').click()");
  await until(
    "!document.querySelector('.sidebar.is-open') && !document.querySelector('.main-shell').inert",
  );
  check(true, "mobile overlay dismisses drawer and restores the page");
  await evaluate("document.querySelector('.mobile-toggle').click()");
  await until("document.querySelector('.sidebar.is-open')");
  await evaluate("document.querySelector('.sidebar .modules-nav').click()");
  await until("!document.querySelector('.sidebar.is-open')");
  check(true, "selecting a mobile navigation item closes the drawer");
  check(
    await evaluate(
      "(()=>{const content=document.querySelector('.workspace-content'),bar=document.querySelector('.topbar'),before=bar.getBoundingClientRect().top;content.scrollTop=600;return content.scrollTop>0&&bar.getBoundingClientRect().top===before&&window.scrollY===0;})()",
    ),
    "mobile content scrolls beneath a stationary navbar",
  );
  await call("Emulation.setEmulatedMedia", { media: "print" });
  check(
    await evaluate(
      "getComputedStyle(document.querySelector('.topbar')).display==='none' && getComputedStyle(document.querySelector('.workspace-content')).overflow==='visible' && getComputedStyle(document.querySelector('#root')).overflow!=='hidden'",
    ),
    "print layout expands content and hides workspace chrome",
  );
  await call("Emulation.setEmulatedMedia", { media: "screen" });
  check(errors.length === 0, "no browser runtime exceptions");
  check(
    external.length === 0,
    "focused layout checks make no external requests",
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
