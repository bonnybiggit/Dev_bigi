import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import { build } from "esbuild";

const root = path.resolve(import.meta.dirname, "../..");
const chromePath = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
].find((file) => fs.existsSync(file));
const run = path.join(root, ".local", "cloud-access-ui-" + Date.now());
let server, chrome, ws, origin, send, bundle;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check) {
  for (let n = 0; n < 150; n++) {
    let value;
    try {
      value = await check();
    } catch (error) {
      if (!["EBUSY", "ENOENT"].includes(error.code)) throw error;
    }
    if (value) return value;
    await wait(100);
  }
  throw Error("Isolated browser fixture timed out");
}
before(
  async () => {
    if (!chromePath) return;
    fs.mkdirSync(run, { recursive: true });
    const mocks = {
      AuthContext:
        'const user={id:"parent-fixture",schoolId:"a".repeat(24),role:"parent"};export const useAuth=()=>({user,logout:async()=>{window.fixtureLogout=true}});',
      api: 'window.fixtureReplica={schoolId:"a".repeat(24),paired:true,stale:false,syncedAt:new Date().toISOString(),ageSeconds:0,maxAgeSeconds:300,revision:1};export const api={interceptors:{response:{use:()=>1,eject:()=>{}}},get:async path=>{if(path==="/cloud-sync/info")return{data:{mode:"receiver",readOnly:true}};if(window.fixtureOffline)throw Error("Fixture offline");return{data:{...window.fixtureReplica}}}};',
    };
    const built = await build({
      stdin: {
        contents:
          'import React from "react";import{createRoot}from"react-dom/client";import{CloudAccessProvider}from"./frontend/src/context/CloudAccessContext.jsx";createRoot(document.getElementById("root")).render(<CloudAccessProvider><main data-fixture-records>Authorized school record</main></CloudAccessProvider>);',
        resolveDir: root,
        loader: "jsx",
      },
      write: false,
      bundle: true,
      jsx: "automatic",
      format: "esm",
      define: { "process.env.NODE_ENV": '"production"' },
      loader: { ".svg": "dataurl" },
      plugins: [
        {
          name: "isolated-portal-contexts",
          setup(plugin) {
            plugin.onResolve(
              {
                filter: /AuthContext$|\/lib\/api$/,
              },
              (args) => {
                const key =
                  Object.keys(mocks).find((name) => args.path.endsWith(name)) ||
                  "empty";
                return { path: key, namespace: "fixture" };
              },
            );
            plugin.onLoad({ filter: /.*/, namespace: "fixture" }, (args) => ({
              contents: mocks[args.path],
              loader: "jsx",
              resolveDir: root,
            }));
          },
        },
      ],
    });
    bundle = built.outputFiles[0].text;
    server = http.createServer((req, res) => {
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'self' data: blob:; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:",
      );
      if (req.url === "/fixture.js") {
        res.setHeader("Content-Type", "text/javascript");
        res.end(bundle);
      } else if (req.url === "/styles.css") {
        res.setHeader("Content-Type", "text/css");
        res.end(
          fs
            .readFileSync(path.join(root, "frontend/src/styles.css"), "utf8")
            .replace('@import "tailwindcss";', ""),
        );
      } else if (req.url === "/logoUpload.js") {
        res.setHeader("Content-Type", "text/javascript");
        res.end(
          fs.readFileSync(path.join(root, "frontend/src/lib/logoUpload.js")),
        );
      } else {
        res.setHeader("Content-Type", "text/html");
        res.end(
          '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/styles.css"></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>',
        );
      }
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = "http://127.0.0.1:" + server.address().port;
    const profile = path.join(run, "chrome-profile");
    chrome = spawn(
      chromePath,
      [
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-networking",
        "--disable-component-update",
        "--disable-sync",
        "--remote-debugging-port=0",
        "--user-data-dir=" + profile,
        "about:blank",
      ],
      { windowsHide: true, stdio: "ignore" },
    );
    const portFile = path.join(profile, "DevToolsActivePort");
    const port = await until(
      () =>
        fs.existsSync(portFile) &&
        fs.readFileSync(portFile, "utf8").split("\n")[0],
    );
    const target = await (
      await fetch("http://127.0.0.1:" + port + "/json/new?about:blank", {
        method: "PUT",
      })
    ).json();
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener("open", resolve, { once: true });
      ws.addEventListener("error", reject, { once: true });
    });
    let id = 0;
    const pending = new Map();
    ws.addEventListener("message", (event) => {
      const packet = JSON.parse(event.data);
      if (packet.id && pending.has(packet.id)) {
        const call = pending.get(packet.id);
        pending.delete(packet.id);
        packet.error
          ? call.reject(Error(packet.error.message))
          : call.resolve(packet.result);
      }
    });
    send = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const key = ++id;
        pending.set(key, { resolve, reject });
        ws.send(JSON.stringify({ id: key, method, params }));
      });
    await send("Page.enable");
  },
  { timeout: 60000 },
);
after(async () => {
  if (send)
    try {
      await Promise.race([send("Browser.close"), wait(1000)]);
    } catch {
      /* Browser can close before acknowledgement. */
    }
  ws?.close();
  if (chrome && chrome.exitCode === null) chrome.kill();
  if (server) await new Promise((resolve) => server.close(resolve));
});
async function evaluate(expression) {
  const value = await send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (value.exceptionDetails)
    throw Error(value.exceptionDetails.text + ": " + value.result.description);
  return value.result.value;
}

test(
  "remote portal hides expired/unreachable records and restores them after reconnection on mobile and desktop",
  { skip: !chromePath },
  async () => {
    for (const width of [1280, 375, 320]) {
      await send("Emulation.setDeviceMetricsOverride", {
        width,
        height: 800,
        deviceScaleFactor: 1,
        mobile: width < 700,
      });
      await send("Page.navigate", { url: origin + "/fixture" });
      await until(() =>
        evaluate(
          'Boolean(document.querySelector("[data-fixture-records]"))',
        ).catch(() => false),
      );
      await until(() =>
        evaluate('document.body.textContent.includes("Last school sync")'),
      );
      assert.equal(
        await evaluate("document.documentElement.scrollWidth>innerWidth"),
        false,
      );
      await evaluate(
        'window.fixtureReplica={...window.fixtureReplica,stale:true,ageSeconds:301};window.dispatchEvent(new Event("online"))',
      );
      await until(() =>
        evaluate('Boolean(document.querySelector(".cloud-stale-page"))'),
      );
      assert.equal(
        await evaluate(
          'Boolean(document.querySelector("[data-fixture-records]"))',
        ),
        false,
      );
      assert.equal(
        await evaluate("document.documentElement.scrollWidth>innerWidth"),
        false,
      );
      await evaluate(
        'window.fixtureReplica={...window.fixtureReplica,stale:false,ageSeconds:0,revision:2};window.dispatchEvent(new Event("online"))',
      );
      await until(() =>
        evaluate('Boolean(document.querySelector("[data-fixture-records]"))'),
      );
      await evaluate(
        'window.fixtureOffline=true;window.dispatchEvent(new Event("online"))',
      );
      await until(() =>
        evaluate(
          'document.body.textContent.includes("Reconnecting to the remote portal")',
        ),
      );
      assert.equal(
        await evaluate(
          'Boolean(document.querySelector("[data-fixture-records]"))',
        ),
        false,
      );
      await evaluate(
        'window.fixtureOffline=false;document.querySelector(".cloud-stale-page .primary").click()',
      );
      await until(() =>
        evaluate('Boolean(document.querySelector("[data-fixture-records]"))'),
      );
    }
  },
);
