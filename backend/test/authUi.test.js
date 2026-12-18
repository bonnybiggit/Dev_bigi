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
let workerRevision = 1;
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
      api: 'const first="a".repeat(24),second="b".repeat(24);const logo="data:image/svg+xml,"+encodeURIComponent(\'<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#101e38"/></svg>\');const school=id=>({name:id===second?"Second School":"Bright Future School",address:id===second?"22 Second Road":"12 School Road",city:"Ikeja",country:"Nigeria",phone:"08012345678",email:"office@school.test",logoUrl:logo});export const api={defaults:{baseURL:"/api"},get:async path=>{window.fixtureRequests=(window.fixtureRequests||[]).concat(path);if(path==="/auth/installation")return{data:{ownerAccess:false}};if(path==="/branding/installation")return{data:new URLSearchParams(location.search).get("fixture")==="multi"?{school:null,schoolId:null}:{school:school(first),schoolId:first}};const identity=path.split("/").at(-1);const id=identity===second?second:identity===first||identity.toUpperCase()==="SCH-11111111-1111-4111-8111-111111111111"?first:null;if(!id)throw{response:{status:404,data:{message:"School not found"}}};return{data:{school:school(id),schoolId:id}}}};export const errorMessage=e=>e.response?.data?.message||e.message||"Fixture error";',
    };
    // Keep the real AuthProvider, login pages and route guards. Only simulate
    // network responses and replace unrelated workspace screens.
    mocks.api += `
      api.interceptors = {response:{use(){},eject(){}}};
      const get = api.get;
      api.get = async path => {
        if (path === "/auth/installation" && location.search === "?fixture=owner") return {data:{ownerAccess:true}};
        if (path === "/registration") return {data:{enabled:true}};
        if (path === "/auth/me") {
          if (location.search.includes("session=parent"))
            return {data:{user:{role:"parent",schoolId:first}}};
          throw {response:{status:401}};
        }
        if (path === "/cloud-sync/info") return {data:{readOnly:false}};
        return get(path);
      };
      api.post = async (path, body) => {
        window.fixtureLogin = [path,body];
        if (window.failure) throw {response:{status:window.failure,data:{message:"private diagnostic"}}};
        if (!window.loginUser) throw {response:{status:401}};
        return {data:{user:window.loginUser, school:school(first)}};
      };
    `;
    mocks.screen =
      "export default function Screen(){return <div data-workspace/>}";
    mocks.Layout = 'export {Outlet as default} from "react-router-dom"';
    mocks.DesktopSetup =
      "export default function Setup({children}){return children}";
    const built = await build({
      stdin: {
        contents: `
          import {createRoot} from "react-dom/client";
          import {BrowserRouter} from "react-router-dom";
          import {ThemeProvider} from "./frontend/src/context/ThemeContext.jsx";
          import {AuthProvider} from "./frontend/src/context/AuthContext.jsx";
          import App from "./frontend/src/App.jsx";
          import {startPwa} from "./frontend/src/lib/pwa";
          startPwa();
          createRoot(document.getElementById("root")).render(
            <BrowserRouter><ThemeProvider><AuthProvider><App/></AuthProvider></ThemeProvider></BrowserRouter>
          );
        `,
        resolveDir: root,
        loader: "jsx",
      },
      outfile: "fixture.js",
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
            // Vite supplies town data through import.meta.glob. Test manual entry without town suggestions.
            plugin.onLoad(
              { filter: /LocationFields\.jsx$/ },
              ({ path: file }) => ({
                loader: "jsx",
                contents: fs
                  .readFileSync(file, "utf8")
                  .replace(/import\.meta\.glob\([^)]+\)/, "{}"),
              }),
            );
            plugin.onResolve(
              {
                filter:
                  /\/lib\/api$|\/components\/(Layout|DesktopSetup|FinanceLayout)$|^\.\/pages\//,
              },
              (args) => {
                const name = args.path.split("/").pop();
                if (
                  [
                    "Register",
                    "Landing",
                    "Login",
                    "StudentLogin",
                    "PortalSelection",
                  ].includes(name)
                )
                  return;
                return {
                  path: Object.hasOwn(mocks, name) ? name : "screen",
                  namespace: "fixture",
                };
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
    bundle = built.outputFiles.find((file) => file.path.endsWith(".js")).text;
    const landingCss = built.outputFiles.find((file) =>
      file.path.endsWith(".css"),
    ).text;
    server = http.createServer((req, res) => {
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'self' data: blob:; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:",
      );
      if (
        [
          "/sw.js",
          "/manifest.webmanifest",
          "/icons/bigischool-180.png",
          "/icons/bigischool-192.png",
          "/icons/bigischool-512.png",
        ].includes(req.url)
      ) {
        res.setHeader(
          "Content-Type",
          req.url.endsWith(".js")
            ? "text/javascript"
            : req.url.endsWith(".png")
              ? "image/png"
              : "application/manifest+json",
        );
        const asset = fs.readFileSync(
          path.join(root, "frontend/public", req.url),
        );
        res.end(
          req.url === "/sw.js"
            ? asset + "\n// fixture " + workerRevision
            : asset,
        );
      } else if (req.url === "/fixture.js") {
        res.setHeader("Content-Type", "text/javascript");
        res.end(bundle);
      } else if (req.url === "/styles.css") {
        res.setHeader("Content-Type", "text/css");
        res.end(
          fs
            .readFileSync(path.join(root, "frontend/src/styles.css"), "utf8")
            .replace('@import "tailwindcss";', "") + landingCss,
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
      assert.deepEqual(submitted, [
        "/auth/" + role + "-login",
        { schoolId, password: "Example-password-123!", [field]: value },
      ]);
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
test(
  "landing sends role-specific credentials and fits mobile and desktop",
  { skip: !chromePath },
  async () => {
    await navigate("/portals");
    await schoolReady();
    await evaluate('localStorage.removeItem("bigischool.loginSchool")');
    await navigate("/?fixture=multi", 320);
    await until(() =>
      evaluate('!!document.querySelector("[name=schoolIdentity]")'),
    );
    assert.equal(
      await evaluate("document.documentElement.scrollWidth > innerWidth"),
      false,
    );
    assert.equal(
      await evaluate('document.querySelector(".landing-register a").pathname'),
      "/register",
    );
    await evaluate('document.querySelector(".password-toggle").click()');
    await until(() =>
      evaluate('document.querySelector("#landing-password").type==="text"'),
    );
    await evaluate('document.querySelector(".landing-link").click()');
    assert.equal(
      await evaluate(
        "document.querySelector('dialog[aria-labelledby=guide-title]').open",
      ),
      true,
    );
    await evaluate(
      "document.querySelector('dialog[aria-labelledby=guide-title]').close()",
    );
    for (const role of ["school_admin", "teacher", "parent", "student"]) {
      await evaluate(
        `{const s=document.querySelector("select[name=role]");s.value="${role}";s.dispatchEvent(new Event("change",{bubbles:true}));}`,
      );
      const student = role === "student";
      const identifier = student ? "ADM01" : "user@example.test";
      const args = await evaluate(
        `(()=>{window.fixtureLogin=null;const f=document.querySelector(".auth-form");f.elements.identifier.value="${identifier}";f.elements.password.value="example";f.requestSubmit();return window.fixtureLogin})()`,
      );
      if (student) {
        assert.equal(args, null);
        await navigate("/", 1280);
        await until(() =>
          evaluate('!!document.querySelector(".landing-school")'),
        );
        assert.equal(
          await evaluate("document.documentElement.scrollWidth > innerWidth"),
          false,
        );
        await evaluate(
          '(()=>{const s=document.querySelector("select[name=role]");s.value="student";s.dispatchEvent(new Event("change",{bubbles:true}))})()',
        );
        assert.deepEqual(
          await evaluate(
            '(()=>{const f=document.querySelector(".auth-form");f.elements.identifier.value="ADM01";f.elements.password.value="example";f.requestSubmit();return window.fixtureLogin})()',
          ),
          [
            "/auth/student-login",
            { schoolId, admissionNumber: "ADM01", password: "example" },
          ],
        );
      } else
        assert.deepEqual(args, [
          "/auth/" + (role === "school_admin" ? "school" : role) + "-login",
          { email: identifier, password: "example" },
        ]);
    }
  },
);

async function chooseRole(role) {
  await evaluate(`{
    const select = document.querySelector("select[name=role]");
    select.value = ${JSON.stringify(role)};
    select.dispatchEvent(new Event("change",{bubbles:true}));
  }`);
}
async function submitLanding(identifier, password = " mock password ") {
  await evaluate(`{
    const form = document.querySelector(".auth-form");
    form.elements.identifier.value = ${JSON.stringify(identifier)};
    form.elements.password.value = ${JSON.stringify(password)};
    form.requestSubmit();
  }`);
}
test(
  "unified login uses the existing endpoints and redirects by authenticated role",
  { skip: !chromePath },
  async () => {
    for (const [role, portal] of [
      ["school_admin", "school"],
      ["teacher", "teacher"],
      ["parent", "parent"],
      ["student", "student"],
    ]) {
      await navigate("/");
      await until(() =>
        evaluate('!!document.querySelector(".landing-school")'),
      );
      await chooseRole(role);
      await evaluate(
        `window.loginUser={role:"${role}",schoolId:"${schoolId}"}`,
      );
      const student = role === "student";
      await submitLanding(student ? " ADM01 " : "user@example.test");
      await until(() =>
        evaluate('!!document.querySelector("[data-workspace]")'),
      );
      assert.deepEqual(await evaluate("window.fixtureLogin"), [
        "/auth/" + portal + "-login",
        {
          schoolId,
          password: " mock password ",
          ...(student
            ? { admissionNumber: "ADM01" }
            : { email: "user@example.test" }),
        },
      ]);
      assert.equal(
        await evaluate("location.pathname"),
        "/" + portal + "/modules",
      );
    }
  },
);
test(
  "temporary passwords and restored sessions follow existing guards",
  { skip: !chromePath },
  async () => {
    await navigate("/");
    await until(() => evaluate('!!document.querySelector(".landing-school")'));
    await chooseRole("teacher");
    await evaluate('window.loginUser={role:"teacher",mustChangePassword:true}');
    await submitLanding("teacher@example.test");
    await until(() => evaluate('location.pathname==="/change-password"'));
    await send("Page.navigate", { url: origin + "/?session=parent" });
    await until(() =>
      evaluate('location.pathname==="/parent/modules"').catch(() => false),
    );
    assert.equal(await evaluate("!!window.fixtureLogin"), false);
  },
);
test(
  "invalid student fields block submission and errors omit server details",
  { skip: !chromePath },
  async () => {
    await navigate("/");
    await until(() => evaluate('!!document.querySelector(".landing-school")'));
    await chooseRole("student");
    await submitLanding("ADM01", "");
    assert.equal(await evaluate("!!window.fixtureLogin"), false);
    await submitLanding("   ");
    const alert = 'document.querySelector("[role=alert]")?.textContent';
    await until(() => evaluate(alert));
    assert.match(await evaluate(alert), /admission number/);
    assert.equal(await evaluate("!!window.fixtureLogin"), false);
    for (const [status, pattern] of [
      [401, /Check your role/],
      [403, /contact your school/],
      [429, /Too many/],
      [500, /connection/],
    ]) {
      await evaluate("window.failure=" + status);
      await submitLanding("ADM01");
      await until(async () => pattern.test(await evaluate(alert)));
      assert.doesNotMatch(
        await evaluate(alert),
        /private diagnostic|mock password/,
      );
      assert.equal(await evaluate("location.pathname"), "/");
    }
  },
);

test(
  "unresolved school codes cannot submit student credentials",
  { skip: !chromePath },
  async () => {
    await navigate("/?school=SCH-22222222-2222-4222-8222-222222222222");
    await chooseRole("student");
    await submitLanding("ADM01");
    await until(() =>
      evaluate(
        'document.querySelector("[role=alert]")?.textContent.includes("school ID")',
      ),
    );
    assert.equal(await evaluate("!!window.fixtureLogin"), false);
  },
);
test(
  "Super Admin uses the separate owner login and dashboard",
  { skip: !chromePath },
  async () => {
    await navigate("/login?fixture=owner");
    await evaluate(`{
    window.loginUser={role:"super_admin"};
    const form=document.querySelector(".auth-form");
    form.elements.email.value="owner@example.test";
    form.elements.password.value="mock password";
    form.requestSubmit();
  }`);
    await until(() => evaluate('location.pathname==="/modules"'));
    assert.deepEqual(await evaluate("window.fixtureLogin"), [
      "/auth/login",
      { email: "owner@example.test", password: "mock password" },
    ]);
  },
);

test(
  "Forgot Password explains the selected role and returns to the unchanged form",
  { skip: !chromePath },
  async () => {
    await navigate("/");
    await until(() => evaluate('!!document.querySelector(".landing-school")'));
    for (const [role, pattern] of [
      ["school_admin", /school code and registered email/],
      ["teacher", /teaching account/],
      ["parent", /reset your parent portal password/],
      ["student", /student portal password reset/],
    ]) {
      await chooseRole(role);
      await evaluate('document.querySelector(".landing-link").click()');
      const text = await evaluate(
        'document.querySelector("dialog[open]").textContent',
      );
      assert.match(text, pattern);
      assert.match(text, /Never share/);
      await evaluate('document.querySelector("dialog[open] button").click()');
      assert.equal(
        await evaluate('document.querySelector("select[name=role]").value'),
        role,
      );
      assert.equal(
        await evaluate('!!document.querySelector("dialog[open]")'),
        false,
      );
      assert.equal(await evaluate("!!window.fixtureLogin"), false);
    }
  },
);

test(
  "public registration opens from the landing page and returns to sign in",
  { skip: !chromePath },
  async () => {
    await navigate("/", 375);
    await evaluate('document.querySelector(".landing-register a").click()');
    await until(() =>
      evaluate(
        '!!document.querySelector(".registration-page input[name=city]")',
      ),
    );
    assert.equal(await evaluate("location.pathname"), "/register");
    assert.equal(
      await evaluate("document.documentElement.scrollWidth > innerWidth"),
      false,
    );
    await evaluate(
      'document.querySelector(".registration-page a[href=\\"/\\"]").click()',
    );
    await until(() =>
      evaluate('!!document.querySelector(".landing-register")'),
    );
    assert.equal(await evaluate("location.pathname"), "/");
  },
);

test(
  "public support links, content and return navigation fit mobile and desktop",
  { skip: !chromePath },
  async () => {
    const brand = JSON.parse(
      fs.readFileSync(path.join(root, "branding/brand.json"), "utf8"),
    );
    for (const width of [320, 1280]) {
      await navigate("/", width);
      await until(() =>
        evaluate('!!document.querySelector(".landing-school")'),
      );
      for (const [route, title] of [
        ["help", "Help Centre"],
        ["terms", "Terms and Conditions"],
        ["contact", "Contact"],
      ]) {
        const links = await evaluate(
          `Array.from(document.querySelectorAll(".support-footer a"),a=>[a.textContent,a.getAttribute("href"),a.getBoundingClientRect().height>=44 && a.checkVisibility()])`,
        );
        assert.deepEqual(links, [
          ["Chat with Us", brand.contactUrl, true],
          ["Help", "/help", true],
          ["Terms", "/terms", true],
          ["Contact", "/contact", true],
        ]);
        await evaluate(
          `document.querySelector('.support-footer a[href="/${route}"]').click()`,
        );
        await until(() =>
          evaluate('!!document.querySelector(".public-info h1")'),
        );
        assert.equal(await evaluate("location.pathname"), "/" + route);
        assert.equal(
          await evaluate('document.querySelector("h1").textContent'),
          title,
        );
        assert.equal(
          await evaluate("document.documentElement.scrollWidth>innerWidth"),
          false,
        );
        const text = await evaluate(
          'document.querySelector("main").textContent',
        );
        if (route === "help") {
          assert.deepEqual(
            await evaluate(
              'Array.from(document.querySelectorAll("main summary"),s=>s.textContent)',
            ),
            ["School Administrator", "Teacher", "Parent", "Student"],
          );
          assert.match(text, /admission number/);
          assert.match(text, /six-digit code/);
          assert.match(text, /temporary password/);
          assert.equal(
            await evaluate(
              'document.querySelector("main section a[href*=register]").pathname',
            ),
            "/register",
          );
        } else if (route === "terms") {
          assert.match(text, /Pending approval/);
          assert.equal(
            await evaluate('document.querySelector("main form")'),
            null,
          );
        } else {
          assert(text.includes(brand.companyName));
          assert.doesNotMatch(
            text,
            /office@school.test|08012345678|Bright Future School/,
          );
          assert.deepEqual(
            await evaluate(
              'Array.from(document.querySelectorAll("a[target=_blank]"),a=>[a.href,a.rel])',
            ),
            [
              [brand.contactUrl, "noopener noreferrer"],
              [brand.contactUrl, "noopener noreferrer"],
            ],
          );
        }
        await evaluate('document.querySelector(".support-return").click()');
        await until(() =>
          evaluate('!!document.querySelector(".landing-register")'),
        );
        assert.equal(await evaluate("location.pathname"), "/");
      }
    }
  },
);

test(
  "browser activates the worker and stores only static icons across public routes",
  { skip: !chromePath },
  async () => {
    await navigate("/");
    await until(() =>
      evaluate(
        "navigator.serviceWorker.getRegistration().then(r=>!!r?.active)",
      ),
    );
    await send("Page.navigate", { url: origin + "/help" });
    await until(() =>
      evaluate('!!document.querySelector(".public-info")').catch(() => false),
    );
    assert.equal(
      await evaluate("navigator.serviceWorker.controller.scriptURL"),
      origin + "/sw.js",
    );
    const cached = await evaluate(`(async()=>{
    const names = await caches.keys();
    return (await Promise.all(names.map(async name=>(await (await caches.open(name)).keys()).map(r=>r.url)))).flat().sort();
  })()`);
    assert.deepEqual(
      cached,
      [180, 192, 512].map(
        (size) => origin + "/icons/bigischool-" + size + ".png",
      ),
    );
  },
);
test(
  "manual installation instructions can be dismissed",
  { skip: !chromePath },
  async () => {
    await navigate("/", 320);
    const opened = '!!document.querySelector(".install-dialog[open]")';
    await evaluate('document.querySelector(".install-trigger").click()');
    assert.match(
      await evaluate('document.querySelector(".install-dialog").textContent'),
      /Safari.*Add to Home Screen.*Chrome or Edge/,
    );
    await evaluate(
      'document.querySelector(".install-dialog .btn:last-child").click()',
    );
    assert.equal(await evaluate(opened), false);
  },
);

const installOpen = '!!document.querySelector(".install-dialog[open]")';
const installButton = '!!document.querySelector(".install-trigger")';
async function installPage(installed = false) {
  await navigate("/");
  await evaluate('localStorage.removeItem("bigischool.install.dismissed")');
  await evaluate(
    installed
      ? 'localStorage.setItem("bigischool.install.installed","1")'
      : 'localStorage.removeItem("bigischool.install.installed")',
  );
  await navigate("/", 1280);
}
async function nativeOffer(outcome = "accepted") {
  assert(
    await evaluate(`(()=>{
    const event=new Event("beforeinstallprompt",{cancelable:true});
    event.prompt=async()=>{window.prompts=(window.prompts||0)+1};
    event.userChoice=Promise.resolve({outcome:${JSON.stringify(outcome)}});
    window.dispatchEvent(event);
    return event.defaultPrevented;
  })()`),
  );
  await until(() =>
    evaluate('!!document.querySelector(".install-dialog .primary")'),
  );
}

test(
  "first install offers the native prompt once and hides the button on acceptance",
  { skip: !chromePath },
  async () => {
    await installPage();
    await nativeOffer();
    await until(() => evaluate(installOpen));
    await evaluate(
      'document.querySelector(".install-dialog .primary").click()',
    );
    await until(() => evaluate("!" + installButton));
    assert.equal(await evaluate("window.prompts"), 1);
    assert.equal(
      await evaluate('localStorage.getItem("bigischool.install.installed")'),
      "1",
    );
  },
);

test(
  "appinstalled hides installation controls across reloads",
  { skip: !chromePath },
  async () => {
    await installPage();
    await evaluate('window.dispatchEvent(new Event("appinstalled"))');
    await until(() => evaluate("!" + installButton));
    await navigate("/");
    assert.equal(await evaluate(installButton), false);
    assert.equal(await evaluate(installOpen), false);
  },
);

test(
  "fresh eligibility after uninstall restores a usable button without an automatic popup",
  { skip: !chromePath },
  async () => {
    await installPage(true);
    assert.equal(await evaluate(installButton), false);
    await nativeOffer();
    assert.equal(await evaluate(installButton), true);
    assert.equal(await evaluate(installOpen), false);
    assert.equal(
      await evaluate('localStorage.getItem("bigischool.install.installed")'),
      null,
    );
    await evaluate(
      'document.querySelector(".install-trigger").click();document.querySelector(".install-dialog .primary").click()',
    );
    await until(() => evaluate("!" + installButton));
    assert.equal(await evaluate("window.prompts"), 1);
  },
);

test(
  "browser continuation and native dismissal suppress repeated popups",
  { skip: !chromePath },
  async () => {
    await installPage();
    await nativeOffer();
    await until(() => evaluate(installOpen));
    await evaluate(
      'document.querySelector(".install-dialog .btn:last-child").click()',
    );
    assert.equal(await evaluate("window.prompts||0"), 0);
    await navigate("/");
    await nativeOffer("dismissed");
    assert.equal(await evaluate(installOpen), false);
    await evaluate(
      'document.querySelector(".install-trigger").click();document.querySelector(".install-dialog .primary").click()',
    );
    await until(() =>
      evaluate('!document.querySelector(".install-dialog .primary")'),
    );
    await nativeOffer();
    assert.equal(await evaluate(installOpen), false);
    assert.equal(await evaluate(installButton), true);
    assert.equal(await evaluate("window.prompts"), 1);
  },
);

test(
  "Edge parses the manifest and worker updates wait for active windows",
  { skip: !chromePath },
  async () => {
    await navigate("/");
    await evaluate(`{
   const link=document.createElement("link");
   link.rel="manifest";
   link.href="/manifest.webmanifest";
   document.head.append(link);
 }`);
    const manifest = await send("Page.getAppManifest");
    assert.equal(manifest.url, origin + "/manifest.webmanifest");
    assert.deepEqual(manifest.errors, []);
    assert.equal(JSON.parse(manifest.data).display, "standalone");
    await evaluate(
      "window.originalController=navigator.serviceWorker.controller;true",
    );
    workerRevision++;
    await evaluate(
      "navigator.serviceWorker.ready.then(async r=>{await r.update();return true})",
    );
    await until(() =>
      evaluate(
        'navigator.serviceWorker.ready.then(r=>r.waiting?.state==="installed")',
      ),
    );
    assert(
      await evaluate(
        "!!window.originalController && navigator.serviceWorker.controller===window.originalController",
      ),
    );
  },
);
test(
  "standalone launches and Electron skip the install UI",
  { skip: !chromePath },
  async () => {
    for (const flag of [
      "window.desktopPreview={}",
      'Object.defineProperty(navigator,"standalone",{value:true})',
    ]) {
      await evaluate('localStorage.removeItem("bigischool.install.installed")');
      const { identifier } = await send(
        "Page.addScriptToEvaluateOnNewDocument",
        { source: flag },
      );
      try {
        await navigate("/");
        assert.equal(
          await evaluate('!!document.querySelector(".install-trigger")'),
          false,
        );
      } finally {
        await send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
      }
    }
  },
);
