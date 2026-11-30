// Optional announcement browser drill on a disposable local test database.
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
export async function verifyAnnouncementsUI({ config, fixture, cookies }) {
  const run = path.join(root, ".local", `announcements-ui-${Date.now()}`);
  await fs.mkdir(run, { recursive: true });
  const profile = await fs.mkdtemp(
    path.join(os.tmpdir(), "announcements-edge-"),
  );
  let server,
    browser,
    socket,
    id = 0;
  const pending = new Map(),
    errors = [],
    external = [],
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
      if (r.method === "Page.javascriptDialogOpening")
        call("Page.handleJavaScriptDialog", {
          accept: true,
          promptText: "Reviewed browser publication",
        }).catch((e) => errors.push(e.message));
      if (
        r.method === "Network.requestWillBeSent" &&
        /^https?:/.test(r.params.request.url) &&
        new URL(r.params.request.url).origin !== origin
      )
        external.push(r.params.request.url);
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
      if (r.exceptionDetails)
        throw new Error(
          r.exceptionDetails.exception?.description || r.exceptionDetails.text,
        );
      return r.result.value;
    };
    const until = async (expression) => {
      for (let i = 0; i < 130; i++) {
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
        `(()=>{const el=[...document.querySelectorAll('form label')].find(l=>l.textContent.trim().startsWith(${JSON.stringify(label)})).querySelector('input,select,textarea');Object.getOwnPropertyDescriptor(el instanceof HTMLSelectElement?HTMLSelectElement.prototype:el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));})()`,
      );
    const click = (label) =>
      evaluate(
        `[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)}).click()`,
      );
    const cardButton = (title, label) =>
      evaluate(
        `[...[...document.querySelectorAll('.notice-card')].find(c=>c.querySelector('h2').textContent===${JSON.stringify(title)}).querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)}).click()`,
      );
    const hasCard = (title) =>
      `[...document.querySelectorAll('.notice-card h2')].some(h=>h.textContent===${JSON.stringify(title)})`;
    const manage = async () => {
      await click("Manage notices");
      await until("document.querySelectorAll('.notice-card').length>0");
    };
    async function draft(title, body, publishing = null) {
      await click("New notice");
      await setField("Title", title);
      await setField("Notice text", body);
      await setField("Priority", "urgent");
      if (publishing) await setField("Publishing date", publishing);
      await setField("Reason", "Browser draft creation");
    }
    async function publish(title) {
      await evaluate("document.querySelector('form').requestSubmit()");
      await until(`!document.querySelector('form') && ${hasCard(title)}`);
      await cardButton(title, "Publish notice");
      await until(
        "document.body.innerText.includes('Notice published. Scheduled dates and recipient permissions apply.')",
      );
    }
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
    await navigate("/school/announcements");
    await until(
      "[...document.querySelectorAll('button')].some(b=>b.textContent==='Manage notices')",
    );
    await manage();
    await draft(
      "Browser urgent notice",
      "<strong>School update</strong> Bring your notebooks.",
    );
    await evaluate(
      "[...document.querySelectorAll('fieldset label')].find(l=>l.textContent.trim()==='teacher').querySelector('input').click()",
    );
    await publish("Browser urgent notice");
    check(
      true,
      "Administrator creates and publishes a role-targeted urgent school notice",
    );
    await authorize("teacher");
    await navigate("/teacher/announcements");
    await until(hasCard("Browser urgent notice"));
    check(true, "Teacher receives an eligible school notice");
    await manage();
    await draft("Browser class reminder", "Bring your class exercise book.");
    const choice = await evaluate(
      "[...document.querySelectorAll('form select')].find(s=>s.closest('label').textContent.startsWith('Assigned class')).options[1].value",
    );
    await setField("Assigned class", choice);
    check(
      await evaluate(
        "![...document.querySelectorAll('form select option')].some(o=>o.textContent==='School-wide') && ![...document.querySelectorAll('fieldset label')].some(l=>l.textContent.trim()==='teacher')",
      ),
      "Teacher editor cannot select school-wide or staff recipients",
    );
    await publish("Browser class reminder");
    check(true, "Teacher publishes only to an assigned class and subject");
    await authorize("student");
    await call("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 844,
      deviceScaleFactor: 1,
      mobile: true,
    });
    await navigate("/student/announcements");
    await until(
      `${hasCard("Browser urgent notice")} && ${hasCard("Browser class reminder")}`,
    );
    check(true, "Student receives school and own-class notices");
    check(
      await evaluate(
        "!document.querySelector('.notice-card .homework-text strong') && document.body.innerText.includes('<strong>School update</strong>')",
      ),
      "Notice text is escaped rather than rendered as HTML",
    );
    check(
      await evaluate("document.documentElement.scrollWidth <= innerWidth + 1"),
      "390px announcement view has no page overflow",
    );
    const screenshot = await call("Page.captureScreenshot", { format: "png" });
    await fs.writeFile(
      path.join(run, "mobile-notices.png"),
      Buffer.from(screenshot.data, "base64"),
    );
    const before = await evaluate(
      "fetch('/api/student/announcements/summary').then(r=>r.json()).then(d=>d.unread)",
    );
    await cardButton("Browser urgent notice", "Mark read");
    await until(
      "[...document.querySelectorAll('.notice-card')].find(c=>c.querySelector('h2').textContent==='Browser urgent notice')?.innerText.includes('Mark unread')",
    );
    check(true, "Student marks the current version read");
    await navigate("/student/dashboard");
    await until(
      `document.querySelector('.notice-notifications')?.innerText.includes(${JSON.stringify(String(before - 1) + " unread")})`,
    );
    check(true, "Dashboard unread count reflects the read receipt");
    await authorize("parent");
    await navigate(`/parent/children/${fixture.student.id}/announcements`);
    await until(hasCard("Browser urgent notice"));
    await cardButton("Browser urgent notice", "Mark read");
    await until(
      "[...document.querySelectorAll('.notice-card')].find(c=>c.querySelector('h2').textContent==='Browser urgent notice')?.innerText.includes('Mark unread')",
    );
    check(true, "Parent records read state for the selected child");
    await navigate(`/parent/children/${fixture.student.id}/dashboard`);
    await until(
      "document.querySelector('.notice-notifications')?.innerText.includes('View announcements')",
    );
    check(
      !(await evaluate(
        "document.querySelector('.notice-notifications').innerText.includes('Browser urgent notice')",
      )),
      "Parent dashboard excludes this child's read notice from unread alerts",
    );
    await navigate(`/parent/children/${fixture.sibling.id}/dashboard`);
    await until(
      "document.querySelector('.notice-notifications')?.innerText.includes('Browser urgent notice')",
    );
    check(true, "Sibling dashboard retains its independent unread alert");
    await navigate(`/parent/children/${fixture.sibling.id}/announcements`);
    await until(hasCard("Browser urgent notice"));
    check(
      await evaluate(
        `!(${hasCard("Browser class reminder")}) && [...document.querySelectorAll('.notice-card')].find(c=>c.querySelector('h2').textContent==='Browser urgent notice').innerText.includes('Mark read')`,
      ),
      "Sibling targeting and parent read state remain independent",
    );
    await authorize("admin");
    await navigate("/school/announcements");
    await until(
      "[...document.querySelectorAll('button')].some(b=>b.textContent==='Manage notices')",
    );
    await manage();
    const future = new Date(Date.now() + 3600000);
    const local = new Date(
      future.getTime() - future.getTimezoneOffset() * 60000,
    )
      .toISOString()
      .slice(0, 16);
    await draft("Browser scheduled notice", "Future school event", local);
    await publish("Browser scheduled notice");
    await authorize("student");
    await navigate("/student/announcements");
    await until(hasCard("Browser urgent notice"));
    check(
      !(await evaluate(hasCard("Browser scheduled notice"))),
      "Scheduled publications remain hidden from recipients",
    );
    check(
      external.length === 0,
      "Announcement workflow makes no external HTTP requests",
    );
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
    assert(path.basename(profile).startsWith("announcements-edge-"));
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
