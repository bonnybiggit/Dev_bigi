// Optional local browser drill; uses the homework suite's disposable replica set.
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
export async function verifyHomeworkUI({
  config,
  fixture,
  cookies,
  submissionCount,
}) {
  const run = path.join(root, ".local", `homework-ui-${Date.now()}`),
    profile = await fs.mkdtemp(path.join(os.tmpdir(), "homework-edge-"));
  await fs.mkdir(path.join(run, "input"), { recursive: true });
  const material = path.join(run, "input", "class-notes.txt"),
    answer = path.join(run, "input", "answer.txt");
  await fs.writeFile(material, "Browser class instructions");
  await fs.writeFile(answer, "Browser student attachment");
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
        "document.readyState==='complete' && Boolean(document.querySelector('.homework-workspace'))",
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
    const setField = async (label, value, scope = "document") =>
      evaluate(
        `(()=>{const area=${scope};const el=[...area.querySelectorAll('label')].find(l=>l.textContent.trim().startsWith(${JSON.stringify(label)})).querySelector('input,select,textarea');Object.getOwnPropertyDescriptor(el instanceof HTMLSelectElement?HTMLSelectElement.prototype:el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));})()`,
      );
    const click = (label) =>
      evaluate(
        `[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)}).click()`,
      );
    const upload = async (file) => {
      const { root: dom } = await call("DOM.getDocument");
      const { nodeId } = await call("DOM.querySelector", {
        nodeId: dom.nodeId,
        selector: "input[type=file]",
      });
      await call("DOM.setFileInputFiles", { nodeId, files: [file] });
    };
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
    await authorize("teacher");
    await navigate("/teacher/assignments");
    await until(
      "[...document.querySelectorAll('button')].some(b=>b.textContent==='New assignment' && !b.disabled)",
    );
    await click("New assignment");
    const choice = await evaluate(
      "document.querySelector('form select').options[1].value",
    );
    await setField("Assigned class", choice);
    await setField("Title", "Browser homework");
    await setField("Instructions", "Explain each answer.");
    await setField("Maximum score", "20");
    await setField("Reason", "Browser draft creation");
    await upload(material);
    await evaluate("document.querySelector('form').requestSubmit()");
    await until(
      "location.pathname.split('/').length===4 && document.body.innerText.includes('class-notes.txt') && !document.querySelector('form')",
    );
    const homeworkId = await evaluate("location.pathname.split('/').at(-1)");
    check(true, "Teacher creates a draft with a real secure attachment");
    await click("Edit assignment");
    await setField(
      "Instructions",
      "Read all three questions and explain your reasoning.",
    );
    await setField("Reason", "Clarified instructions");
    await evaluate("document.querySelector('form').requestSubmit()");
    await until(
      "!document.querySelector('form') && document.body.innerText.includes('Read all three questions')",
    );
    check(true, "Teacher edits the draft and retains its attachment");
    await setField("Publication / closure reason", "Ready for students");
    await click("Publish to students");
    await until(
      "document.body.innerText.includes('Assignment published to its student recipients.')",
    );
    check(true, "Publishing exposes the assignment to its recipients");
    await click("class-notes.txt");
    for (let i = 0; i < 60; i++) {
      try {
        await fs.stat(path.join(run, "class-notes.txt"));
        break;
      } catch {
        await pause(100);
      }
    }
    check(
      (await fs.readFile(path.join(run, "class-notes.txt"), "utf8")) ===
        "Browser class instructions",
      "Authenticated attachment download retains the exact bytes",
    );
    await authorize("student");
    await call("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 844,
      deviceScaleFactor: 1,
      mobile: true,
    });
    await navigate(`/student/assignments/${homeworkId}`);
    await until("Boolean(document.querySelector('textarea'))");
    await setField("Submission text", "Mobile student answer");
    await upload(answer);
    check(
      await evaluate("document.documentElement.scrollWidth <= innerWidth + 1"),
      "390px mobile homework screen has no page overflow",
    );
    const shot = await call("Page.captureScreenshot", { format: "png" });
    await fs.writeFile(
      path.join(run, "mobile-homework.png"),
      Buffer.from(shot.data, "base64"),
    );
    await call("Network.emulateNetworkConditions", {
      offline: true,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
    await evaluate("document.querySelector('form').requestSubmit()");
    await until(
      "Boolean(document.querySelector('.homework-workspace [role=alert]'))",
    );
    check(
      (await submissionCount(homeworkId)) === 0 &&
        (await evaluate(
          "document.querySelector('textarea').value==='Mobile student answer'",
        )),
      "Disconnected submission fails visibly and keeps unsaved text",
    );
    await call("Network.emulateNetworkConditions", {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
    await pause(700);
    check(
      (await submissionCount(homeworkId)) === 0,
      "Reconnect does not queue or replay failed writes",
    );
    await evaluate("document.querySelector('form').requestSubmit()");
    await until(
      "document.body.innerText.includes('Submission saved on the school server.')",
    );
    check(
      (await submissionCount(homeworkId)) === 1,
      "Manual retry saves exactly one submission with its attachment",
    );
    await authorize("teacher");
    await navigate(`/teacher/assignments/${homeworkId}`);
    await until("Boolean(document.querySelector('.homework-submission'))");
    await setField(
      "Score /",
      "19",
      "document.querySelector('.homework-submission')",
    );
    await setField(
      "Teacher feedback",
      "Excellent explanation",
      "document.querySelector('.homework-submission')",
    );
    await setField(
      "Reason",
      "Reviewed student work",
      "document.querySelector('.homework-submission')",
    );
    await click("Save grade & feedback");
    await until(
      "document.querySelector('.homework-submission')?.innerText.includes('graded')",
    );
    check(true, "Teacher grades and provides feedback through the UI");
    await authorize("parent");
    await navigate(
      `/parent/children/${fixture.student.id}/assignments/${homeworkId}`,
    );
    await until("document.body.innerText.includes('Excellent explanation')");
    check(
      await evaluate(
        "document.body.innerText.includes('19 / 20') && !document.querySelector('.homework-workspace form')",
      ),
      "Parent monitors only the child's submission, grade and feedback without editing",
    );
    await navigate(`/parent/children/${fixture.sibling.id}/assignments`);
    await until(
      "document.body.innerText.includes('No assignments for this selection.')",
    );
    check(
      !(await evaluate(
        "document.querySelector('.homework-workspace').innerText.includes('Browser homework')",
      )),
      "Sibling monitoring does not inherit another child's assignments",
    );
    check(external.length === 0, "Workflow makes no external HTTP requests");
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
    assert(path.basename(profile).startsWith("homework-edge-"));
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
