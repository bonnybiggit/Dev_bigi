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
const run = path.join(root, ".local", "backup-ui-" + Date.now());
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
        'export const useAuth=()=>({user:{id:"owner-fixture",schoolId:"a".repeat(24),role:"school_admin",name:"Fixture Owner"}});',
      api: 'const id="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",school="a".repeat(24),schoolCode="SCH-11111111-1111-4111-8111-111111111111";const backup={id,schoolCode,schoolName:"Fixture School",bytes:4096,createdAt:"2026-12-10T01:00:00.000Z",status:"complete",totalRecords:3};const manifest={school:{name:"Fixture School",address:"12 School Road",city:"Ikeja",country:"Nigeria"},schoolId:school,schoolCode,createdAt:backup.createdAt,bytes:4096,totalRecords:3,sha256:"a".repeat(64),collections:[{name:"students",count:2},{name:"schools",count:1}],previews:{students:[{admissionNumber:"ADM-1",firstName:"Ada",lastName:"Student",status:"active"}]}};let schedule={available:true,enabled:false,time:"02:00",cloud:false,timezone:"Africa/Lagos",lastLocalDate:null,lastCloudDate:null};export const api={defaults:{baseURL:"/api"},get:async path=>({data:path.endsWith("/schedule")?{schedule}:{backups:[backup]}}),post:async(path,body,options)=>{window.fixtureCalls=(window.fixtureCalls||[]).concat({path,body});if(window.fixtureHold)await new Promise(resolve=>{window.fixtureRelease=resolve;});if(path.endsWith("/inspect"))return{data:{manifest}};if(path.endsWith("/schedule")){schedule={...schedule,enabled:body.enabled,cloud:body.cloud,time:body.time};return{data:{schedule}};}if(path.endsWith("/status"))return{data:{schoolCode,storage:"mongodb",email:"owner@school.test",keyId:"registered",backups:[]}};if(path.endsWith("/download")){options?.onDownloadProgress?.({loaded:4096,total:4096});return{data:new Blob(["encrypted fixture"],{type:"application/octet-stream"})};}return{data:{backup}};}};export const errorMessage=e=>e.message||"Fixture error";',
    };
    const built = await build({
      stdin: {
        contents:
          'import React from "react";import{createRoot}from"react-dom/client";import{BrowserRouter}from"react-router-dom";import{ThemeProvider}from"./frontend/src/context/ThemeContext.jsx";import SchoolBackups from"./frontend/src/pages/SchoolBackups.jsx";createRoot(document.getElementById("root")).render(<BrowserRouter><ThemeProvider><SchoolBackups/></ThemeProvider></BrowserRouter>);',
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
async function open(width = 375) {
  await send("Emulation.setDeviceMetricsOverride", {
    width,
    height: 800,
    deviceScaleFactor: 1,
    mobile: width < 700,
  });
  await send("Page.navigate", { url: origin + "/school/backups" });
  await until(() =>
    evaluate('document.querySelectorAll("select option").length>1').catch(
      () => false,
    ),
  );
}
const authorize = `(()=>{const section=[...document.querySelectorAll("section")].find(s=>s.querySelector("h2")?.textContent==="Authorize an operation"),inputs=section.querySelectorAll("input");const set=(input,value)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,value);input.dispatchEvent(new Event("input",{bubbles:true}));};set(inputs[0],"Owner-password-123!");set(inputs[1],"Archive-passphrase-123!");})()`;
test(
  "archive inspection feedback, metadata and read-only previews work on desktop and mobile",
  { skip: !chromePath },
  async () => {
    for (const width of [1280, 320]) {
      await open(width);
      await evaluate(authorize);
      await evaluate(
        `(()=>{const select=[...document.querySelectorAll("select")].find(s=>s.textContent.includes("Choose archive"));Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(select,"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");select.dispatchEvent(new Event("change",{bubbles:true}));window.fixtureHold=true;[...document.querySelectorAll("button")].find(b=>b.textContent.trim()==="Inspect archive").click();})()`,
      );
      await until(() =>
        evaluate(
          'document.querySelector(".backup-workspace").getAttribute("aria-busy")==="true"',
        ),
      );
      assert(
        await evaluate(
          'Boolean(document.querySelector(".backup-progress progress"))',
        ),
      );
      await evaluate("window.fixtureHold=false;window.fixtureRelease()");
      await until(() =>
        evaluate('Boolean(document.querySelector(".backup-inspection"))'),
      );
      const result = await evaluate(
        `(()=>{const panel=document.querySelector(".backup-inspection");return{text:panel.textContent,editable:panel.querySelectorAll("input,textarea,[contenteditable=true]").length,overflow:document.documentElement.scrollWidth>innerWidth,credentials:[...document.querySelectorAll("input[type=password]")].map(e=>e.value),request:window.fixtureCalls.find(c=>c.path.endsWith("/inspect"))}})()`,
      );
      assert(result.text.includes("Fixture School"));
      assert(result.text.includes("12 School Road"));
      assert(result.text.includes("4,096 bytes"));
      assert(result.text.includes("Ada"));
      assert.equal(result.editable, 0);
      assert(!result.overflow);
      assert(result.credentials.every((v) => v === ""));
      assert(result.request.body.preview);
    }
  },
);
test(
  "schedule form sends owner authorization, clears secrets and reports protection",
  { skip: !chromePath },
  async () => {
    await open();
    await evaluate(
      `(()=>{const section=[...document.querySelectorAll("section")].find(s=>s.querySelector("h2")?.textContent==="Scheduled encrypted school backups");section.querySelector("input[type=checkbox]").click()})()`,
    );
    await evaluate(
      `(()=>{const section=[...document.querySelectorAll("section")].find(s=>s.querySelector("h2")?.textContent==="Scheduled encrypted school backups");const inputs=section.querySelectorAll("input[type=password]");for(const [i,value] of ["Owner-password-123!","Archive-passphrase-123!"].entries()){Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(inputs[i],value);inputs[i].dispatchEvent(new Event("input",{bubbles:true}));}section.querySelector("form").requestSubmit()})()`,
    );
    await until(() =>
      evaluate(
        'document.body.textContent.includes("Encrypted daily backup scheduled")',
      ),
    );
    const data = await evaluate(
      '({request:window.fixtureCalls.find(c=>c.path.endsWith("/schedule")),stored:JSON.stringify(localStorage),values:[...document.querySelectorAll("input[type=password]")].map(e=>e.value)})',
    );
    assert(data.request.body.enabled);
    assert.equal(data.request.body.time, "02:00");
    assert(data.values.every((v) => v === ""));
    assert(!data.stored.includes("Archive-passphrase"));
    assert(!data.stored.includes("Owner-password"));
  },
);
