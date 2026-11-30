// Optional local browser drill, invoked by PARENT_PORTAL_BROWSER=1 on the portal suite.
// Uses only that suite's disposable replica set and an isolated headless Edge profile.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import express from "express";
import { createApp } from "../backend/src/app.js";
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const projectRoot = fileURLToPath(new URL("../", import.meta.url));
export async function verifyParentPortalUI({
  config,
  email,
  password,
  student,
  peer,
  card,
  peerCard,
  unlock,
}) {
  const run = path.resolve(
    projectRoot,
    ".local",
    `parent-portal-ui-${Date.now()}`,
  );
  await fs.mkdir(run, { recursive: true });
  const profile = await fs.mkdtemp(
    path.join(os.tmpdir(), "parent-portal-edge-"),
  );
  let server,
    browser,
    socket,
    commandId = 0;
  const pending = new Map(),
    errors = [],
    checks = [];
  const check = (value, message) => {
    assert(value, message);
    checks.push(message);
  };
  try {
    const host = express();
    let apiApp;
    host.use((req, res, next) =>
      req.path.startsWith("/api/") ? apiApp(req, res, next) : next(),
    );
    host.use(express.static(path.resolve(projectRoot, "frontend/dist")));
    host.get("/{*route}", (_req, res) =>
      res.sendFile(path.resolve(projectRoot, "frontend/dist/index.html")),
    );
    server = await new Promise((resolve) => {
      const s = host.listen(0, "127.0.0.1", () => resolve(s));
    });
    const origin = `http://127.0.0.1:${server.address().port}`;
    apiApp = createApp({ ...config, FRONTEND_ORIGIN: origin });
    browser = spawn(
      "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
      [
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        "--remote-debugging-port=0",
        "--remote-debugging-address=127.0.0.1",
        `--user-data-dir=${profile}`,
        "about:blank",
      ],
      { windowsHide: true, stdio: "ignore" },
    );
    browser.on("error", (error) => errors.push(error.message));
    let port;
    for (let i = 0; i < 100; i++) {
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
        errors.push(r.params.exceptionDetails.text);
      const p = pending.get(r.id);
      if (p) {
        pending.delete(r.id);
        clearTimeout(p.timer);
        r.error ? p.reject(new Error(r.error.message)) : p.resolve(r.result);
      }
    };
    const call = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = ++commandId;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`Browser timeout: ${method}`));
        }, 15000);
        pending.set(id, { resolve, reject, timer });
        socket.send(JSON.stringify({ id, method, params }));
      });
    const evaluate = async (expression) => {
      const r = await call("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
      return r.result.value;
    };
    const until = async (expression) => {
      for (let i = 0; i < 100; i++) {
        if (await evaluate(expression)) return;
        await pause(100);
      }
      throw new Error(
        "UI condition timed out: " +
          expression +
          "; " +
          (await evaluate("document.body.innerText.slice(-1200)")),
      );
    };
    const navigate = async (route) => {
      await call("Page.navigate", { url: origin + route });
      await until(
        "document.readyState === 'complete' && Boolean(document.querySelector('#root')?.children.length)",
      );
    };
    const setInput = async (selector, value) =>
      evaluate(
        `(()=>{const e=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(e instanceof HTMLSelectElement?HTMLSelectElement.prototype:HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()`,
      );
    await call("Runtime.enable");
    await call("Page.enable");
    await call("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 844,
      deviceScaleFactor: 1,
      mobile: true,
    });
    await navigate("/parent-login");
    await until("Boolean(document.querySelector('#email'))");
    await setInput("#email", email);
    await setInput("#password", password);
    await evaluate("document.querySelector('form').requestSubmit()");
    await until(
      "location.pathname === '/parent' && document.querySelector('select')?.options.length === 3",
    );
    check(true, "Parent login exposes exactly two verified children");
    await setInput("select", student.id);
    await until(
      "location.pathname.endsWith('/dashboard') && document.body.innerText.includes('Welcome, Ada Student')",
    );
    check(
      await evaluate("document.documentElement.scrollWidth <= innerWidth + 1"),
      "390px mobile overview has no horizontal overflow",
    );
    const screenshot = await call("Page.captureScreenshot", { format: "png" });
    await fs.writeFile(
      path.join(run, "mobile-overview.png"),
      Buffer.from(screenshot.data, "base64"),
    );
    await navigate(`/parent/children/${student.id}/results`);
    await until("document.body.innerText.includes('Fee clearance required')");
    check(
      !(await evaluate("document.body.innerText.includes('80.00%')")),
      "Locked results show clearance status without scores",
    );
    await navigate(`/parent/children/${student.id}/report-cards/${card.id}`);
    await until(
      "document.body.innerText.includes('Fee clearance is required')",
    );
    check(
      await evaluate("!document.querySelector('.student-report-card')"),
      "Direct locked report URL renders no printable card",
    );
    await navigate(`/parent/children/${peer.id}/report-cards/${peerCard.id}`);
    await until("Boolean(document.querySelector('.student-report-card'))");
    check(
      await evaluate(
        "document.querySelector('.student-report-card').innerText.includes('Peer Student')",
      ),
      "Sibling report displays only selected child's snapshot",
    );
    await unlock();
    await navigate(`/parent/children/${student.id}/report-cards/${card.id}`);
    await until("Boolean(document.querySelector('.student-report-card'))");
    check(
      await evaluate(
        "document.querySelector('.student-report-card').innerText.includes('Ada Student')",
      ),
      "Payment unlocks the selected child's published report in the browser",
    );
    await call("Emulation.setEmulatedMedia", { media: "print" });
    check(
      await evaluate(
        "[...document.querySelectorAll('.no-print')].every(e=>getComputedStyle(e).display==='none')",
      ),
      "Print media hides parent controls and navigation",
    );
    const pdf = await call("Page.printToPDF", {
      printBackground: true,
      preferCSSPageSize: true,
    });
    const bytes = Buffer.from(pdf.data, "base64");
    check(
      bytes.subarray(0, 4).toString() === "%PDF" && bytes.length > 1000,
      "Published report exports a nonempty print PDF",
    );
    await fs.writeFile(path.join(run, "report-card.pdf"), bytes);
    check(errors.length === 0, "No browser runtime exceptions");
    await fs.writeFile(
      path.join(run, "result.json"),
      JSON.stringify(
        { checks, viewport: { width: 390, height: 844 }, externalData: false },
        null,
        2,
      ),
    );
    return { checks: checks.length, evidence: run };
  } finally {
    if (socket?.readyState === WebSocket.OPEN) socket.close();
    for (const p of pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error("Browser closed"));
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
    assert.equal(
      path.dirname(path.resolve(profile)),
      path.resolve(os.tmpdir()),
    );
    assert(path.basename(profile).startsWith("parent-portal-edge-"));
    await fs
      .rm(profile, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 200,
      })
      .catch(() => {});
  }
}
