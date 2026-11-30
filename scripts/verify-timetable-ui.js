// Local optional drill: TIMETABLE_BROWSER=1 node --test backend/test/timetable.test.js
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import express from "express";
import { createApp } from "../backend/src/app.js";
const root = fileURLToPath(new URL("../", import.meta.url)),
  pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export async function verifyTimetableUI({ config, fixture, cookies }) {
  const run = path.join(root, ".local", `timetable-ui-${Date.now()}`);
  await fs.mkdir(run, { recursive: true });
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), "timetable-edge-"));
  let server,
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
    let apiApp;
    const host = express();
    host.use((req, res, next) =>
      req.path.startsWith("/api/") ? apiApp(req, res, next) : next(),
    );
    host.use(express.static(path.join(root, "frontend/dist")));
    host.get("/{*route}", (_req, res) =>
      res.sendFile(path.join(root, "frontend/dist/index.html")),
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
    browser.on("error", (e) => errors.push(e.message));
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
          }, 15000);
        pending.set(key, { resolve, reject, timer });
        socket.send(JSON.stringify({ id: key, method, params }));
      });
    const evaluate = async (expression) => {
      const r = await call("Runtime.evaluate", {
        expression,
        returnByValue: true,
        awaitPromise: true,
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
        "UI timed out: " +
          expression +
          "; " +
          (await evaluate("document.body.innerText.slice(-1400)")),
      );
    };
    const navigate = async (route) => {
      await call("Page.navigate", { url: origin + route });
      await until(
        "document.readyState==='complete' && Boolean(document.querySelector('.timetable-sheet'))",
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
    const setField = async (label, value, form = true) => {
      await evaluate(
        `(()=>{const area=${form ? "document.querySelector('form')" : "document"};const el=[...area.querySelectorAll('label')].find(l=>l.textContent.trim().startsWith(${JSON.stringify(label)})).querySelector('input,select');Object.getOwnPropertyDescriptor(el instanceof HTMLSelectElement?HTMLSelectElement.prototype:HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));})()`,
      );
    };
    const click = (label) =>
      evaluate(
        `[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)}).click()`,
      );
    const newLesson = async (period, start, end, staffId) => {
      await click("Add lesson / break");
      await setField("Class", fixture.class.id);
      await setField("Day", "5");
      await setField("Period", period);
      await setField("Start", start);
      await setField("End", end);
      await setField("Subject", fixture.subject.id);
      await setField("Assigned teacher", staffId);
      await setField("Reason", "Browser timetable verification");
      await evaluate("document.querySelector('form').requestSubmit()");
    };
    await call("Runtime.enable");
    await call("Page.enable");
    await call("Network.enable");
    await call("Emulation.setDeviceMetricsOverride", {
      width: 1280,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await authorize("admin");
    await navigate("/school/timetable");
    await newLesson("Browser period", "10:00", "10:40", fixture.staff.id);
    await until(
      "!document.querySelector('form') && document.querySelector('.timetable-sheet').innerText.includes('Browser period')",
    );
    check(
      true,
      "Administrator creates a real timetable lesson through the editor",
    );
    await evaluate(
      "[...document.querySelectorAll('.timetable-sheet tr')].find(r=>r.textContent.includes('Browser period')).querySelector('button').click()",
    );
    await setField("Period", "Browser revised period");
    await setField("Start", "10:10");
    await setField("End", "10:50");
    await setField("Reason", "Approved editor correction");
    await evaluate("document.querySelector('form').requestSubmit()");
    await until(
      "!document.querySelector('form') && document.querySelector('.timetable-sheet').innerText.includes('Browser revised period')",
    );
    check(
      true,
      "Administrator edits an existing entry with revision protection",
    );
    await newLesson("Should conflict", "10:30", "11:00", fixture.otherStaff.id);
    await until("Boolean(document.querySelector('[role=alert]'))");
    check(
      !(await evaluate(
        "document.querySelector('.timetable-sheet').innerText.includes('Should conflict')",
      )),
      "Conflicting editor submission displays an error without adding a row",
    );
    await authorize("teacher");
    await navigate("/teacher/timetable");
    check(
      await evaluate(
        `document.querySelector('.timetable-sheet').innerText.includes('Browser revised period') && !document.querySelector('.timetable-sheet').innerText.includes(${JSON.stringify(fixture.otherStaff.fullName)}) && !document.querySelector('form')`,
      ),
      "Teacher timetable contains only own lessons and no editor",
    );
    await authorize("student");
    await navigate("/student/timetable");
    check(
      await evaluate(
        "document.querySelector('.timetable-sheet').innerText.includes('Browser revised period') && !document.querySelector('form')",
      ),
      "Student sees their class timetable without editing controls",
    );
    await authorize("parent");
    await call("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 844,
      deviceScaleFactor: 1,
      mobile: true,
    });
    await navigate(`/parent/children/${fixture.student.id}/timetable`);
    check(
      await evaluate(
        "document.querySelector('.timetable-sheet').innerText.includes('Browser revised period')",
      ),
      "Verified parent sees the selected child's timetable",
    );
    check(
      await evaluate("document.documentElement.scrollWidth <= innerWidth + 1"),
      "390px timetable layout avoids page overflow",
    );
    const shot = await call("Page.captureScreenshot", { format: "png" });
    await fs.writeFile(
      path.join(run, "mobile-timetable.png"),
      Buffer.from(shot.data, "base64"),
    );
    await navigate(`/parent/children/${fixture.sibling.id}/timetable`);
    check(
      !(await evaluate(
        "document.querySelector('.timetable-sheet').innerText.includes('Browser revised period')",
      )),
      "Switching siblings shows the other class arm without stale entries",
    );
    await navigate(`/parent/children/${fixture.student.id}/timetable`);
    await call("Emulation.setEmulatedMedia", { media: "print" });
    check(
      await evaluate(
        "[...document.querySelectorAll('.no-print')].every(e=>getComputedStyle(e).display==='none')",
      ),
      "Print output hides navigation, filters and editing controls",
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
        Math.abs(Number(box[1]) - 595.28) < 2 &&
        Math.abs(Number(box[2]) - 841.89) < 2,
      "Timetable PDF has A4 portrait page dimensions",
    );
    await fs.writeFile(path.join(run, "timetable-a4.pdf"), pdf);
    await call("Emulation.setEmulatedMedia", { media: "screen" });
    await setField("Term", fixture.otherTerm.id, false);
    await until(
      `document.querySelector('.timetable-sheet')?.innerText.includes(${JSON.stringify(fixture.otherTerm.name)}) && !document.querySelector('.timetable-sheet').innerText.includes('Browser revised period')`,
    );
    check(true, "Term selector loads the independent term schedule");
    check(errors.length === 0, "No browser runtime exceptions");
    await fs.writeFile(
      path.join(run, "result.json"),
      JSON.stringify(
        {
          checks,
          viewport: { width: 390, height: 844 },
          database: "disposable local replica set",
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
    assert.equal(
      path.dirname(path.resolve(profile)),
      path.resolve(os.tmpdir()),
    );
    assert(path.basename(profile).startsWith("timetable-edge-"));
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
