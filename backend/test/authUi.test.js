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
const run = path.join(root, ".local", "auth-ui-" + Date.now());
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
        "export const useAuth=()=>({user:null,loading:false,login:async(...args)=>{window.fixtureLogin=args;}});",
      api: 'const first="a".repeat(24),second="b".repeat(24);const logo="data:image/svg+xml,"+encodeURIComponent(\'<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#101e38"/></svg>\');const school=id=>({name:id===second?"Second School":"Bright Future School",address:id===second?"22 Second Road":"12 School Road",city:"Ikeja",country:"Nigeria",phone:"08012345678",email:"office@school.test",logoUrl:logo});export const api={defaults:{baseURL:"/api"},get:async path=>{window.fixtureRequests=(window.fixtureRequests||[]).concat(path);if(path==="/auth/installation")return{data:{ownerAccess:false}};if(path==="/branding/installation")return{data:new URLSearchParams(location.search).get("fixture")==="multi"?{school:null,schoolId:null}:{school:school(first),schoolId:first}};const identity=path.split("/").at(-1);const id=identity===second?second:identity===first||identity.toUpperCase()==="SCH-11111111-1111-4111-8111-111111111111"?first:null;if(!id)throw{response:{status:404,data:{message:"School not found"}}};return{data:{school:school(id),schoolId:id}}}};export const errorMessage=e=>e.response?.data?.message||e.message||"Fixture error";',
    };
    const built = await build({
      stdin: {
        contents:
          'import React from "react";import{createRoot}from"react-dom/client";import{BrowserRouter,Routes,Route}from"react-router-dom";import{ThemeProvider}from"./frontend/src/context/ThemeContext.jsx";import PortalSelection from"./frontend/src/pages/PortalSelection.jsx";import Login from"./frontend/src/pages/Login.jsx";import StudentLogin from"./frontend/src/pages/StudentLogin.jsx";createRoot(document.getElementById("root")).render(<BrowserRouter><ThemeProvider><Routes><Route path="/portals" element={<PortalSelection/>}/><Route path="/school-login" element={<Login schoolLogin/>}/><Route path="/teacher-login" element={<Login teacherLogin/>}/><Route path="/parent-login" element={<Login parentLogin/>}/><Route path="/student-login" element={<StudentLogin/>}/><Route path="/login" element={<Login/>}/></Routes></ThemeProvider></BrowserRouter>);',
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

const schoolId = "a".repeat(24);
async function navigate(path, width = 375) {
  await send("Emulation.setDeviceMetricsOverride", {
    width,
    height: 800,
    deviceScaleFactor: 1,
    mobile: width < 700,
  });
  await send("Page.navigate", { url: origin + path });
  await until(() =>
    evaluate('Boolean(document.querySelector(".auth-card"))').catch(
      () => false,
    ),
  );
}
async function schoolReady(name = "Bright Future School") {
  await until(() =>
    evaluate(
      'document.querySelector(".auth-school-identity").textContent.includes(' +
        JSON.stringify(name) +
        ")",
    ),
  );
}
test(
  "registered branding and balanced portal grid fit desktop/mobile with dark mode and company link",
  { skip: !chromePath },
  async () => {
    for (const width of [1280, 375, 320]) {
      await navigate("/portals", width);
      await schoolReady();
      await until(() =>
        evaluate('document.querySelector(".school-logo")?.naturalWidth>0'),
      );
      const result = await evaluate(`(()=>{
      const cards=[...document.querySelectorAll(".portal-choice")].map(el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}});
      return {cards,overflow:document.documentElement.scrollWidth>innerWidth,address:document.querySelector(".auth-school-identity").textContent,schoolEntryVisible:[...document.querySelectorAll("input[name=schoolIdentity]")].some(e=>e.checkVisibility()),footer:document.querySelector(".auth-footer a").href,links:[...document.querySelectorAll(".portal-choice")].map(e=>e.getAttribute("href"))};
    })()`);
      assert.equal(result.cards.length, 4);
      assert.equal(result.cards[0].y, result.cards[1].y);
      assert.equal(result.cards[2].y, result.cards[3].y);
      assert(result.cards[2].y > result.cards[0].y);
      assert.equal(result.cards[0].width, result.cards[1].width);
      assert(!result.overflow);
      assert(!result.schoolEntryVisible);
      assert(result.address.includes("12 School Road"));
      assert.equal(result.footer, "https://wa.me/2348168026276");
      assert(result.links.every((path) => path.includes("school=" + schoolId)));
      const previous = await evaluate("document.documentElement.dataset.theme");
      await evaluate('document.querySelector(".theme-control").click()');
      await until(() =>
        evaluate(
          "document.documentElement.dataset.theme!==" +
            JSON.stringify(previous),
        ),
      );
    }
  },
);
test(
  "all four sign-ins preserve school, toggle passwords and submit existing role credentials",
  { skip: !chromePath },
  async () => {
    for (const role of ["school", "teacher", "student", "parent"]) {
      await navigate("/" + role + "-login", role === "school" ? 1280 : 375);
      await schoolReady();
      assert(
        (
          await evaluate(
            'document.querySelector(".auth-back").getAttribute("href")',
          )
        ).includes(schoolId),
      );
      await evaluate(
        'document.querySelector("input[name=password]").value="Example-password-123!";document.querySelector(".password-toggle").click()',
      );
      assert.equal(
        await evaluate('document.querySelector("input[name=password]").type'),
        "text",
      );
      await evaluate('document.querySelector(".password-toggle").click()');
      assert.equal(
        await evaluate('document.querySelector("input[name=password]").type'),
        "password",
      );
      const field = role === "student" ? "admissionNumber" : "email";
      const value = role === "student" ? "ADM-1" : "user@school.test";
      await evaluate(
        `document.querySelector('input[name="${field}"]').value=${JSON.stringify(value)};document.querySelector("form").requestSubmit()`,
      );
      await until(() => evaluate("Boolean(window.fixtureLogin)"));
      const submitted = await evaluate("window.fixtureLogin");
      assert.equal(submitted[0].schoolId, schoolId);
      assert.equal(submitted[0].password, "Example-password-123!");
      assert.equal(submitted[1], role === "school");
      assert.equal(submitted[2], role === "teacher");
      assert.equal(submitted[3], role === "student");
      if (role !== "student") assert.equal(submitted[4], role === "parent");
      const fit = await evaluate(
        '(()=>{const icon=document.querySelector(".input-icon > svg").getBoundingClientRect(),input=document.querySelector(".input-icon input").getBoundingClientRect();return {overflow:document.documentElement.scrollWidth>innerWidth,clear:icon.right<=input.left}})()',
      );
      assert(!fit.overflow);
      assert(fit.clear);
      await evaluate('document.querySelector(".auth-back").click()');
      await until(() =>
        evaluate('Boolean(document.querySelector(".portal-grid"))'),
      );
      await schoolReady();
      assert((await evaluate("location.search")).includes(schoolId));
    }
  },
);
test(
  "shared-server school codes resolve once and explicit choices retain the right school",
  { skip: !chromePath },
  async () => {
    await navigate("/portals?fixture=multi");
    await evaluate('localStorage.removeItem("bigischool.loginSchool")');
    await navigate("/portals?fixture=multi");
    await until(() =>
      evaluate(
        'Boolean(document.querySelector("input[name=schoolIdentity]")?.getClientRects().length)',
      ),
    );
    await evaluate(
      `(()=>{const input=document.querySelector("input[name=schoolIdentity]");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"SCH-11111111-1111-4111-8111-111111111111");input.dispatchEvent(new Event("input",{bubbles:true}))})()`,
    );
    await schoolReady();
    await evaluate('document.querySelector("a[href*=student-login]").click()');
    await until(() =>
      evaluate(
        'Boolean(document.querySelector("input[name=admissionNumber]"))',
      ),
    );
    await schoolReady();
    assert((await evaluate("location.search")).includes(schoolId));
    await navigate("/parent-login?school=" + "b".repeat(24));
    await schoolReady("Second School");
    await evaluate('document.querySelector(".auth-back").click()');
    await until(() =>
      evaluate('Boolean(document.querySelector(".portal-grid"))'),
    );
    await schoolReady("Second School");
  },
);
test(
  "customer owner URL stays blocked and registration link remains available",
  { skip: !chromePath },
  async () => {
    await navigate("/login");
    await until(() => evaluate('location.pathname==="/portals"'));
    assert(
      !(await evaluate("document.body.textContent")).includes("Super Admin"),
    );
    await navigate("/school-login");
    await schoolReady();
    assert.equal(
      await evaluate(
        'document.querySelector(".auth-register").getAttribute("href")',
      ),
      "/register",
    );
  },
);
