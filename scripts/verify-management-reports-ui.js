// Focused browser verification through Vite middleware; no production/installer build.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import express from "express";
import { createServer } from "vite";
import { createApp } from "../backend/src/app.js";
const root = fileURLToPath(new URL("../", import.meta.url)),
  pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export async function verifyManagementReportsUI({ config, fixture, cookies }) {
  const run = path.join(root, ".local", `management-reports-ui-${Date.now()}`);
  await fs.mkdir(run, { recursive: true });
  const profile = await fs.mkdtemp(
    path.join(os.tmpdir(), "management-reports-edge-"),
  );
  let vite,
    server,
    browser,
    socket,
    id = 0;
  const pending = new Map(),
    errors = [],
    checks = [];
  const check = (value, message) => {
    assert(value, message);
    checks.push(message);
  };
  try {
    vite = await createServer({
      root: path.join(root, "frontend"),
      envDir: false,
      define: { "import.meta.env.VITE_API_URL": JSON.stringify("/api") },
      configFile: path.join(root, "frontend/vite.config.js"),
      server: {
        middlewareMode: true,
        hmr: false,
        watch: { ignored: ["**/*"] },
      },
      logLevel: "error",
    });
    let apiApp;
    const host = express();
    host.use((req, res, next) =>
      req.path.startsWith("/api/") ? apiApp(req, res, next) : next(),
    );
    host.use(vite.middlewares);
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
    browser.on("error", (e) => errors.push(e.message));
    let port;
    for (let i = 0; i < 150; i++) {
      try {
        port = (
          await fs.readFile(path.join(profile, "DevToolsActivePort"), "utf8")
        ).split("\n")[0];
        break;
      } catch {
        await pause(100);
      }
    }
    assert(port, "Headless browser did not start");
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
        const key = ++id,
          timer = setTimeout(() => {
            pending.delete(key);
            reject(new Error("Browser timeout: " + method));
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
        throw new Error(
          r.exceptionDetails.exception?.description || r.exceptionDetails.text,
        );
      return r.result.value;
    };
    const until = async (expression) => {
      for (let i = 0; i < 250; i++) {
        if (await evaluate(expression)) return;
        await pause(100);
      }
      throw new Error(
        "UI timed out: " +
          expression +
          "; " +
          (await evaluate("document.body.innerText.slice(-1800)")),
      );
    };
    const navigate = async (route) => {
      await call("Page.navigate", { url: origin + route });
      await until(
        "document.readyState==='complete' && Boolean(document.querySelector('#root')?.children.length)",
      );
    };
    const authorize = (role) =>
      call("Network.setCookie", {
        name: "dev_bigi_session",
        value: cookies[role].slice("dev_bigi_session=".length),
        url: origin,
        httpOnly: true,
        sameSite: "Strict",
      });
    const setField = async (label, value) =>
      evaluate(
        `(()=>{const el=[...document.querySelectorAll('form label')].find(l=>l.textContent.trim().startsWith(${JSON.stringify(label)})).querySelector('input,select');Object.getOwnPropertyDescriptor(el instanceof HTMLSelectElement?HTMLSelectElement.prototype:HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));})()`,
      );
    const click = (label) =>
      evaluate(
        `[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)}).click()`,
      );
    await call("Runtime.enable");
    await call("Page.enable");
    await call("Network.enable");
    await call("Browser.setDownloadBehavior", {
      behavior: "allow",
      downloadPath: run,
    });
    await call("Emulation.setDeviceMetricsOverride", {
      width: 1280,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await authorize("admin");
    await navigate("/school/reports");
    await until("Boolean(document.querySelector('form'))");
    await setField("Academic session", fixture.session.id);
    await setField("Class", fixture.class.id);
    await setField("Arm", "A");
    await setField("From", "2026-10-01");
    await setField("To", "2026-10-31");
    await evaluate("document.querySelector('form').requestSubmit()");
    await until(
      "Boolean(document.querySelector('.management-report-sheet tbody tr'))",
    );
    check(
      await evaluate(
        "document.querySelectorAll('.management-report-sheet tbody tr').length===1 && document.querySelector('.management-report-sheet tbody').innerText.includes('Primary 1 / A')",
      ),
      "Report filters generate the expected class/arm aggregate",
    );
    check(
      !(await evaluate(
        "document.querySelector('.management-report-sheet').innerText.includes('PRIVATE-STUDENT')",
      )),
      "Rendered analytics contain no private student details",
    );
    await setField("Arm", "B");
    await click("Export all groups CSV");
    let csvFile;
    for (let i = 0; i < 100; i++) {
      csvFile = (await fs.readdir(run)).find((n) => n.endsWith(".csv"));
      if (csvFile) break;
      await pause(100);
    }
    assert(csvFile, "CSV download did not complete");
    const csv = await fs.readFile(path.join(run, csvFile), "utf8");
    check(
      csv.includes('"Primary 1 / A"') &&
        !csv.includes('"Primary 1 / B"') &&
        csv.includes('"2026-10-01"'),
      "CSV uses the last applied filters rather than unsaved edits",
    );
    await call("Emulation.setEmulatedMedia", { media: "print" });
    check(
      await evaluate(
        "[...document.querySelectorAll('.no-print')].every(e=>getComputedStyle(e).display==='none')",
      ),
      "A4 printing hides filters, actions and navigation",
    );
    const pdf = Buffer.from(
      (
        await call("Page.printToPDF", {
          printBackground: true,
          preferCSSPageSize: true,
        })
      ).data,
      "base64",
    );
    const box = pdf
      .toString("latin1")
      .match(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)/);
    check(
      pdf.subarray(0, 4).toString() === "%PDF" &&
        box &&
        Math.abs(Number(box[1]) - 841.89) < 2 &&
        Math.abs(Number(box[2]) - 595.28) < 2,
      "Management report PDF uses A4 landscape dimensions",
    );
    await fs.writeFile(path.join(run, "management-report-a4.pdf"), pdf);
    await call("Emulation.setEmulatedMedia", { media: "screen" });
    await setField("Report", "finance");
    await setField("Group finance by", "category");
    await evaluate("document.querySelector('form').requestSubmit()");
    await until(
      "document.querySelector('.management-report-sheet')?.innerText.includes('Invoice finance summary')",
    );
    check(
      await evaluate(
        "document.querySelector('.management-report-sheet').innerText.includes('300.01') && document.querySelectorAll('input[type=date]').length===0",
      ),
      "Finance renders exact totals and omits unsupported date filters",
    );
    await call("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 844,
      deviceScaleFactor: 1,
      mobile: true,
    });
    check(
      await evaluate("document.documentElement.scrollWidth<=innerWidth+1"),
      "Mobile report view keeps wide tables inside their scroll container",
    );
    const shot = await call("Page.captureScreenshot", { format: "png" });
    await fs.writeFile(
      path.join(run, "mobile-report.png"),
      Buffer.from(shot.data, "base64"),
    );
    await authorize("teacher");
    await navigate("/school/reports");
    await until("location.pathname==='/teacher'");
    check(
      await evaluate("!document.querySelector('.management-report-sheet')"),
      "Teacher cannot open the management reporting interface",
    );
    check(errors.length === 0, "No browser runtime exceptions");
    await fs.writeFile(
      path.join(run, "result.json"),
      JSON.stringify(
        {
          checks,
          viewport: { width: 390, height: 844 },
          database: "disposable local replica set",
          productionBuild: false,
        },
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
    if (vite) await vite.close();
    assert.equal(
      path.dirname(path.resolve(profile)),
      path.resolve(os.tmpdir()),
    );
    assert(path.basename(profile).startsWith("management-reports-edge-"));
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
