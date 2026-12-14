import { lanConnection } from "../src/services/lanConnection.js";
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
const run = path.join(root, ".local", "branding-ui-" + Date.now());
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
        'const user={id:"fixture",name:"Test User",role:new URLSearchParams(location.search).get("role")||"school_admin",schoolId:"fixture-school"}; export const useAuth=()=>({user,school:{name:("Bright Future International School With A Long Full School Name "+"Extended Campus Name ".repeat(8)).slice(0,160),address:("12 School Road, Community Education District "+"Extended Street Address ".repeat(15)).slice(0,300),city:"Ikeja",country:"Nigeria",logoUrl:"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII="},logout:async()=>{}});',
      WorkspaceLicenseContext:
        'export const WorkspaceLicenseProvider=({children})=>children; export const useWorkspaceLicense=()=>({state:"active",readOnly:false});',
      ThemeContext:
        'import React from "react"; export const ThemeControl=()=>React.createElement("button",{className:"theme-control"},"Theme");',
      "react-router-dom":
        'import React from "react"; export const useNavigate=()=>()=>{}; export const useLocation=()=>({pathname:"/"});export const Link=({to,children,className,...rest})=>React.createElement("a",{href:to,className},children);export const NavLink=Link;export const Outlet=()=>React.createElement("div",{style:{height:"2200px"}},"Isolated scroll content",React.createElement("section",{className:"panel"},React.createElement("div",{className:"table-scroll"},React.createElement("table",{style:{minWidth:900}},React.createElement("tbody",null,React.createElement("tr",null,React.createElement("td",null,"School records"))))),React.createElement("div",{className:"stats-grid"},...[1,2,3].map(n=>React.createElement("section",{key:n,className:"stat-card"},"Records "+n)))));',
      api: 'let read=false;const row=()=>({key:"a".repeat(64),title:"School announcement",kind:"announcement",path:"/student/announcements?notification="+"a".repeat(64),createdAt:"2026-12-01T12:00:00.000Z",read}); export const api={get:async(path)=>{if(window.fixtureOffline)throw Error("Offline");return {data:path==="/notifications"?{records:[row()],total:1,unread:read?0:1,page:1}:{student:{passportUrl:""}}}},post:async()=>{if(window.fixtureOffline)throw Error("Offline");read=true;return{};},defaults:{baseURL:"/api"}};export const errorMessage=()=>"Fixture error";',
      GlobalSearch:
        'import React from "react"; export default ()=>React.createElement("div",{className:"global-search"},React.createElement("input",{"aria-label":"Search"}));',
      empty: "export default ()=>null;",
    };
    mocks.api =
      "const connectionInfo=" +
      JSON.stringify(
        await lanConnection({
          serverUrl: "https://192.168.1.20:5443",
          fingerprint: "AB".repeat(32),
          rootFingerprint: "CD".repeat(32),
        }),
      ) +
      ";" +
      mocks.api.replace(
        'data:path==="/notifications"?',
        'data:path==="/connection"?connectionInfo:path==="/notifications"?',
      );
    const built = await build({
      stdin: {
        contents:
          'import React from "react";import{createRoot}from"react-dom/client";import Layout from "./frontend/src/components/Layout.jsx";import ConnectionStatus from "./frontend/src/components/ConnectionStatus.jsx";createRoot(document.getElementById("root")).render(<><ConnectionStatus/><Layout/></>);',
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
                filter:
                  /AuthContext$|WorkspaceLicenseContext$|ThemeContext$|react-router-dom$|\/lib\/api$|LicenseNotice$|WorkspaceWelcome$|NoticeNotifications$|NotificationRecord$/,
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
  "all five portals keep the topbar and school identity stationary while content and menus scroll",
  { skip: !chromePath, timeout: 60000 },
  async () => {
    for (const role of [
      "super_admin",
      "school_admin",
      "teacher",
      "student",
      "parent",
    ]) {
      await send("Emulation.setDeviceMetricsOverride", {
        width: role === "teacher" ? 1024 : 1280,
        height: 720,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await send("Page.navigate", { url: origin + "/?role=" + role });
      await until(async () =>
        evaluate('Boolean(document.querySelector(".sidebar-menu"))').catch(
          () => false,
        ),
      );
      const result = await evaluate(`(async()=>{
      document.documentElement.dataset.theme="dark";
      const sidebar=document.querySelector(".sidebar"), identity=document.querySelector(".sidebar-identity"), header=document.querySelector(".topbar"), content=document.querySelector(".workspace-content"), menu=document.querySelector(".sidebar-menu");
      menu.insertAdjacentHTML("beforeend","<div style='height:1600px'>Menu overflow fixture</div>");
      const before={header:header.getBoundingClientRect().top,identity:identity.getBoundingClientRect().top};
      content.scrollTop=900;menu.scrollTop=600;await new Promise(requestAnimationFrame);
      return {before,after:{header:header.getBoundingClientRect().top,identity:identity.getBoundingClientRect().top},contentScroll:content.scrollTop,menuScroll:menu.scrollTop,bodyOverflow:document.documentElement.scrollHeight>innerHeight+1,name:identity.querySelector(".brand-name").textContent,address:identity.textContent,sideOverflow:sidebar.scrollWidth>sidebar.clientWidth,contentBottom:content.getBoundingClientRect().bottom,viewport:innerHeight};
    })()`);
      assert.equal(result.after.header, result.before.header, role);
      assert.equal(result.after.identity, result.before.identity, role);
      assert(
        result.contentScroll > 0 && result.menuScroll > 0,
        JSON.stringify(result),
      );
      assert.equal(result.bodyOverflow, false, JSON.stringify(result));
      assert.equal(result.sideOverflow, false, role);
      assert(result.name.includes("Long Full School Name"));
      assert(result.address.includes("12 School Road"));
      assert(result.contentBottom <= result.viewport + 1);
      const controlsFit = await evaluate(
        'document.querySelector(".sidebar-bottom").getBoundingClientRect().bottom <= innerHeight',
      );
      assert(controlsFit, role + " sidebar controls must remain accessible");
    }
  },
);

test(
  "mobile sidebar wraps long school names in light mode and printing releases scroll constraints",
  { skip: !chromePath },
  async () => {
    await send("Emulation.setDeviceMetricsOverride", {
      width: 375,
      height: 667,
      deviceScaleFactor: 1,
      mobile: true,
    });
    await send("Page.navigate", { url: origin + "/?role=school_admin" });
    await until(async () =>
      evaluate('Boolean(document.querySelector(".mobile-toggle"))').catch(
        () => false,
      ),
    );
    await evaluate(
      'document.documentElement.dataset.theme="light";document.querySelector(".mobile-toggle").click();',
    );
    await until(async () =>
      evaluate(
        'document.querySelector(".sidebar").classList.contains("is-open")',
      ),
    );
    const mobile = await evaluate(
      '({horizontal:document.documentElement.scrollWidth>innerWidth,sidebarFits:document.querySelector(".sidebar").scrollWidth<=document.querySelector(".sidebar").clientWidth,name:document.querySelector(".brand-name").textContent,dialog:document.querySelector(".sidebar").getAttribute("aria-modal")})',
    );
    assert.equal(mobile.horizontal, false);
    assert.equal(mobile.sidebarFits, true);
    assert.equal(mobile.dialog, "true");
    assert(
      await evaluate(
        'document.querySelector(".sidebar-bottom").getBoundingClientRect().bottom <= innerHeight',
      ),
    );
    await send("Emulation.setEmulatedMedia", { media: "print" });
    const print = await evaluate(
      '({sidebar:getComputedStyle(document.querySelector(".sidebar")).display,header:getComputedStyle(document.querySelector(".topbar")).display,overflow:getComputedStyle(document.querySelector(".workspace-content")).overflowY})',
    );
    assert.equal(print.sidebar, "none");
    assert.equal(print.header, "none");
    assert.equal(print.overflow, "visible");
    await send("Emulation.setEmulatedMedia", { media: "screen" });
  },
);

test(
  "real browser validates local PNG/JPG/WebP, normalizes WebP, and rejects corrupt or oversized selections",
  { skip: !chromePath },
  async () => {
    const result = await evaluate(`(async()=>{
    const {prepareLogoUpload}=await import("/logoUpload.js");const canvas=document.createElement("canvas");canvas.width=8;canvas.height=8;canvas.getContext("2d").fillRect(0,0,8,8);
    const file=async(type,name)=>new File([await new Promise(resolve=>canvas.toBlob(resolve,type))],name,{type});
    const png=await prepareLogoUpload(await file("image/png","logo.png"));
    const jpg=await prepareLogoUpload(await file("image/jpeg","logo.jpg"));
    const webp=await prepareLogoUpload(await file("image/webp","logo.webp"));
    const errors=[];for(const bad of [new File(["<svg/>"],"logo.svg",{type:"image/svg+xml"}),new File(["not an image"],"logo.png",{type:"image/png"}),new File([new Uint8Array(262145)],"logo.png",{type:"image/png"})]){try{await prepareLogoUpload(bad);errors.push(false)}catch{errors.push(true)}}
    canvas.width=1025;canvas.height=1;try{await prepareLogoUpload(await file("image/png","huge.png"));errors.push(false)}catch{errors.push(true)}
    return {png:png.payload.contentType,jpg:jpg.payload.contentType,webp:webp.payload.contentType,webpPreview:webp.preview.startsWith("data:image/png;base64,"),errors};
  })()`);
    assert.deepEqual(result, {
      png: "image/png",
      jpg: "image/jpeg",
      webp: "image/png",
      webpPreview: true,
      errors: [true, true, true, true],
    });
  },
);

test(
  "notification bell fits mobile, persists offline reads and syncs on reconnect",
  { skip: !chromePath },
  async () => {
    await send("Emulation.setDeviceMetricsOverride", {
      width: 375,
      height: 667,
      deviceScaleFactor: 1,
      mobile: true,
    });
    await send("Page.navigate", { url: origin + "/?role=student" });
    await until(() =>
      evaluate('Boolean(document.querySelector(".notification-count"))').catch(
        () => false,
      ),
    );
    await evaluate('document.querySelector(".notification-trigger").click()');
    await until(() =>
      evaluate('Boolean(document.querySelector(".notification-popover li"))'),
    );
    const fits = await evaluate(
      '(()=>{const r=document.querySelector(".notification-popover").getBoundingClientRect();return r.left>=0 && r.right<=innerWidth && r.bottom<=innerHeight})()',
    );
    assert(fits);
    await evaluate(
      'window.fixtureOffline=true;document.querySelector(".notification-popover li button").click()',
    );
    await until(() =>
      evaluate('!document.querySelector(".notification-count")'),
    );
    const queued = await evaluate(
      'JSON.parse(localStorage.getItem("bigi-notifications:fixture-school:fixture:student"))',
    );
    assert.equal(queued.pending.length, 1);
    assert.equal(queued.unread, 0);
    assert.equal(
      await evaluate(
        'document.querySelector(".notification-popover li a").getAttribute("href")',
      ),
      "/student/announcements?notification=" + "a".repeat(64),
    );
    await evaluate(
      'window.fixtureOffline=false;window.dispatchEvent(new Event("online"))',
    );
    await until(() =>
      evaluate(
        'JSON.parse(localStorage.getItem("bigi-notifications:fixture-school:fixture:student")).pending.length===0',
      ),
    );
    await evaluate(
      'document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape"}))',
    );
    assert.equal(
      await evaluate(
        'Boolean(document.querySelector(".notification-popover"))',
      ),
      false,
    );
  },
);

test(
  "shared navbar stays compact and aligned across portals and screen sizes",
  { skip: !chromePath },
  async () => {
    for (const role of [
      "super_admin",
      "school_admin",
      "teacher",
      "student",
      "parent",
    ]) {
      for (const width of [1280, 1024, 800, 375, 320]) {
        await send("Emulation.setDeviceMetricsOverride", {
          width,
          height: 720,
          deviceScaleFactor: 1,
          mobile: width < 700,
        });
        await send("Page.navigate", { url: origin + "/?role=" + role });
        await until(() =>
          evaluate(
            'Boolean(document.querySelector(".global-search-input"))',
          ).catch(() => false),
        );
        const box = await evaluate(
          '(()=>{const header=document.querySelector(".topbar").getBoundingClientRect();const controls=[".notification-trigger",".license-pill",".theme-control",".avatar"].map(s=>{const r=document.querySelector(".workspace-controls "+s).getBoundingClientRect();return {center:r.top+r.height/2,left:r.left,right:r.right,height:r.height}});const search=document.querySelector(".global-search-input").getBoundingClientRect();return {height:header.height,horizontal:document.documentElement.scrollWidth>innerWidth,controls,search:{top:search.top,bottom:search.bottom,left:search.left,right:search.right},headerBottom:header.bottom,summary:Boolean(document.querySelector(".notice-notifications"))}})()',
        );
        assert(
          box.height <= (width > 900 ? 58 : 90),
          role + " " + width + " " + JSON.stringify(box),
        );
        assert(!box.horizontal, role + " overflow at " + width);
        assert(!box.summary);
        assert(
          box.search.right <= width &&
            box.search.left >= 0 &&
            box.search.bottom <= box.headerBottom,
        );
        assert(
          Math.max(...box.controls.map((c) => c.center)) -
            Math.min(...box.controls.map((c) => c.center)) <=
            1,
          JSON.stringify(box),
        );
        for (const control of box.controls)
          assert(
            control.left >= 0 && control.right <= width && control.height > 0,
            JSON.stringify(box),
          );
      }
    }
  },
);

test(
  "phone connection panel shows LAN QR and trust steps; reconnect preserves unsaved input",
  { skip: !chromePath },
  async () => {
    await send("Emulation.setDeviceMetricsOverride", {
      width: 320,
      height: 667,
      deviceScaleFactor: 1,
      mobile: true,
    });
    await send("Page.navigate", { url: origin + "/?role=student" });
    await until(() =>
      evaluate(
        'Boolean(document.querySelector(".connection-connected"))',
      ).catch(() => false),
    );
    await evaluate('document.querySelector(".connection-details").open=true');
    await until(() =>
      evaluate(
        'Boolean(document.querySelector(".connection-qr")?.naturalWidth)',
      ),
    );
    const result = await evaluate(
      '(()=>{const panel=document.querySelector(".connection-panel"),box=panel.getBoundingClientRect();return{left:box.left,right:box.right,bottom:box.bottom,overflow:panel.scrollWidth>panel.clientWidth,url:panel.querySelector("input").value,trust:panel.textContent.includes("Certificate Trust Settings"),bypass:panel.textContent.includes("Never bypass TLS warnings")}})()',
    );
    assert.equal(result.url, "https://192.168.1.20:5443");
    assert(result.trust && result.bypass);
    assert(!result.overflow);
    assert(result.left >= 0 && result.right <= 320 && result.bottom <= 667);
    await evaluate(
      'document.querySelector(".connection-details").open=false;document.querySelector(".global-search input").value="Unsaved search";window.fixtureOffline=true;window.dispatchEvent(new Event("focus"))',
    );
    await until(() =>
      evaluate('Boolean(document.querySelector(".connection-offline"))'),
    );
    await evaluate(
      'window.fixtureOffline=false;window.dispatchEvent(new Event("online"))',
    );
    await until(() =>
      evaluate('Boolean(document.querySelector(".connection-recovered"))'),
    );
    assert.equal(
      await evaluate('document.querySelector(".global-search input").value'),
      "Unsaved search",
    );
  },
);

test(
  "mobile portal content scrolls tables locally and keeps navigation close button accessible",
  { skip: !chromePath },
  async () => {
    for (const role of [
      "super_admin",
      "school_admin",
      "teacher",
      "student",
      "parent",
    ]) {
      await send("Emulation.setDeviceMetricsOverride", {
        width: 320,
        height: 667,
        deviceScaleFactor: 1,
        mobile: true,
      });
      await send("Page.navigate", { url: origin + "/?role=" + role });
      await until(() =>
        evaluate(
          'Boolean(document.querySelector(".connection-connected"))',
        ).catch(() => false),
      );
      const fit = await evaluate(
        '(()=>{const table=document.querySelector(".table-scroll"),sidebar=document.querySelector(".sidebar").getBoundingClientRect(),bar=document.querySelector(".connection-status").getBoundingClientRect();return{overflow:document.documentElement.scrollWidth>innerWidth,localScroll:table.scrollWidth>table.clientWidth,sidebarTop:sidebar.top,barBottom:bar.bottom}})()',
      );
      assert(!fit.overflow, role);
      assert(fit.localScroll, role);
      assert(fit.sidebarTop >= fit.barBottom, JSON.stringify(fit));
      await evaluate('document.querySelector(".mobile-toggle").click()');
      await until(() =>
        evaluate(
          'document.querySelector(".sidebar").classList.contains("is-open")',
        ),
      );
      await until(() =>
        evaluate(
          '(()=>{const b=document.querySelector(".mobile-close"),r=b.getBoundingClientRect();return document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)?.closest("button")===b})()',
        ),
      );
      await evaluate('document.querySelector(".mobile-close").click()');
    }
  },
);
test(
  "connection popup closes with X, Escape, outside pointer and its trigger on desktop and mobile",
  { skip: !chromePath },
  async () => {
    for (const width of [1280, 375]) {
      await send("Emulation.setDeviceMetricsOverride", {
        width,
        height: 720,
        deviceScaleFactor: 1,
        mobile: width < 700,
      });
      await send("Page.navigate", { url: origin + "/?role=student" });
      await until(() =>
        evaluate(
          'Boolean(document.querySelector(".connection-connected"))',
        ).catch(() => false),
      );
      const open = async () => {
        await evaluate(
          'document.querySelector(".connection-details > summary").click()',
        );
        await until(() =>
          evaluate('document.querySelector(".connection-details").open'),
        );
      };
      await open();
      await evaluate(
        'document.querySelector(".connection-panel").scrollTop=10000',
      );
      const accessible = await evaluate(
        '(()=>{const button=document.querySelector(".connection-close"),r=button.getBoundingClientRect();return r.width>=44 && r.height>=44 && r.top>=0 && r.bottom<=innerHeight && document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)?.closest("button")===button})()',
      );
      assert(accessible, "close button stays accessible at " + width);
      await evaluate('document.querySelector(".connection-close").click()');
      assert.equal(
        await evaluate('document.querySelector(".connection-details").open'),
        false,
      );
      assert(
        await evaluate(
          'document.activeElement===document.querySelector(".connection-details > summary")',
        ),
      );
      await open();
      await send("Input.dispatchKeyEvent", {
        type: "keyDown",
        key: "Escape",
        code: "Escape",
        windowsVirtualKeyCode: 27,
      });
      assert.equal(
        await evaluate('document.querySelector(".connection-details").open'),
        false,
      );
      assert(
        await evaluate(
          'document.activeElement===document.querySelector(".connection-details > summary")',
        ),
      );
      await open();
      await evaluate(
        'document.querySelector(".connection-details > summary").click()',
      );
      assert.equal(
        await evaluate('document.querySelector(".connection-details").open'),
        false,
      );
      await open();
      await evaluate(
        'document.querySelector(".connection-panel input").dispatchEvent(new PointerEvent("pointerdown",{bubbles:true}))',
      );
      assert.equal(
        await evaluate('document.querySelector(".connection-details").open'),
        true,
      );
      // An outside navigation control must receive the same pointer/click sequence.
      await evaluate(
        'document.querySelector(".notification-trigger").dispatchEvent(new PointerEvent("pointerdown",{bubbles:true}));document.querySelector(".notification-trigger").click()',
      );
      assert.equal(
        await evaluate('document.querySelector(".connection-details").open'),
        false,
      );
      assert(
        await evaluate(
          'Boolean(document.querySelector(".notification-popover"))',
        ),
      );
    }
  },
);
