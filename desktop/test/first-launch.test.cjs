const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { EventEmitter } = require("node:events");
const { pathToFileURL } = require("node:url");
const directory = path.resolve(__dirname, "..");
const tick = () => new Promise((resolve) => setImmediate(resolve));

function bootFixture() {
  const elements = new Map();
  const get = (id) => {
    if (!elements.has(id))
      elements.set(id, {
        value: "",
        hidden: false,
        disabled: false,
        textContent: "",
        listeners: {},
        setAttribute(name, value) {
          this[name] = value;
        },
        addEventListener(name, callback) {
          this.listeners[name] = callback;
        },
      });
    return elements.get(id);
  };
  let render,
    calls = 0,
    resolveConfigure;
  vm.runInNewContext(fs.readFileSync(path.join(directory, "boot.js"), "utf8"), {
    document: {
      getElementById: get,
      documentElement: { style: { setProperty() {} } },
    },
    window: {
      desktopPreview: {
        onStatus(callback) {
          render = callback;
        },
        status: () => new Promise(() => {}),
        configure: () => {
          calls++;
          return new Promise((resolve) => {
            resolveConfigure = resolve;
          });
        },
        retry() {
          calls++;
        },
        chooseMongo() {
          calls++;
        },
        configureFirewall() {
          calls++;
        },
        removeFirewall() {
          calls++;
        },
        exportRoot() {
          calls++;
        },
      },
    },
  });
  return {
    get,
    render,
    calls: () => calls,
    finish: (value) => resolveConfigure(value),
    submit: () => get("connection").listeners.submit({ preventDefault() {} }),
  };
}
test("boot page blocks all setup actions during initialization and ignores stale status responses", async () => {
  const page = bootFixture();
  assert.equal(page.get("connect-button").disabled, true);
  await page.submit();
  assert.equal(page.calls(), 0);
  page.render({
    busy: true,
    revision: 2,
    message: "Preparing components...",
    connection: { mode: "standalone" },
  });
  page.render({ busy: false, revision: 1, message: "Stale ready" });
  for (const id of [
    "connect-button",
    "retry",
    "choose",
    "configure-firewall",
    "remove-firewall",
    "export-root",
  ])
    assert.equal(page.get(id).disabled, true);
  assert.equal(page.get("status").textContent, "Preparing components...");
  page.render({ busy: false, revision: 3, message: "Ready" });
  const pending = page.submit();
  await page.submit();
  assert.equal(page.calls(), 1);
  page.render({ busy: true, revision: 4, message: "Connecting..." });
  page.finish(true);
  await pending;
  assert.equal(
    page.get("connect-button").disabled,
    true,
    "IPC completion must not unlock an initializing backend",
  );
  page.render({ busy: false, revision: 5, message: "Ready" });
  assert.equal(page.get("connect-button").disabled, false);
});
test("late configure races stay locked without surfacing a preview IPC error", async () => {
  const page = bootFixture();
  page.render({ busy: false, revision: 1, message: "Ready" });
  const pending = page.submit();
  page.finish({ busy: true });
  await pending;
  assert.equal(page.get("connect-button").disabled, true);
  assert(!page.get("status").textContent.includes("preview:"));
});

function mainFixture(existing) {
  const ipc = new Map(),
    states = [],
    files = new Map(),
    errors = [],
    windows = [];
  const fixtureRoot = path.resolve(".local/first-launch-memory-profile");
  const configFile = path.join(
    fixtureRoot,
    "SchoolManagementDesktopPreview",
    "installation.json",
  );
  if (existing) files.set(configFile, JSON.stringify(existing));
  let releaseEngine,
    engineCalls = 0,
    worker;
  const engine = new Promise((resolve) => {
    releaseEngine = resolve;
  });
  const app = Object.assign(new EventEmitter(), {
    commandLine: { removeSwitch() {}, appendSwitch() {} },
    setName() {},
    setAppUserModelId() {},
    setPath() {},
    getPath: () => fixtureRoot,
    requestSingleInstanceLock: () => true,
    whenReady: () => Promise.resolve(),
    getVersion: () => "0.3.1",
    quit() {},
    exit() {},
  });
  class Window extends EventEmitter {
    constructor() {
      super();
      windows.push(this);
      this.url = "";
      this.urls = [];
      this.webContents = Object.assign(new EventEmitter(), {
        getURL: () => this.url,
        setWindowOpenHandler() {},
        send: (_name, state) => states.push(state),
      });
    }
    isDestroyed() {
      return false;
    }
    loadFile(file) {
      this.url = pathToFileURL(file).href;
      return Promise.resolve();
    }
    loadURL(url) {
      this.url = url;
      this.urls.push(url);
      return Promise.resolve();
    }
  }
  const session = Object.assign(new EventEmitter(), {
    setCertificateVerifyProc() {},
    setPermissionRequestHandler() {},
    setPermissionCheckHandler() {},
    webRequest: { onBeforeRequest() {}, onBeforeSendHeaders() {} },
  });
  const fakeFs = {
    mkdirSync() {},
    existsSync: (file) => files.has(file),
    readFileSync: (file) => files.get(file),
    writeFileSync: (file, data) => files.set(file, String(data)),
    renameSync: (from, to) => {
      files.set(to, files.get(from));
      files.delete(from);
    },
    appendFileSync() {},
  };
  const electron = {
    app,
    BrowserWindow: Window,
    session: { defaultSession: session },
    utilityProcess: {
      fork() {
        worker = Object.assign(new EventEmitter(), {
          stdout: new EventEmitter(),
          stderr: new EventEmitter(),
          messages: [],
          postMessage(value) {
            this.messages.push(value);
          },
        });
        return worker;
      },
    },
    ipcMain: { handle: (name, callback) => ipc.set(name, callback) },
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (text) => Buffer.from(text),
      decryptString: (value) => value.toString(),
    },
    Menu: { setApplicationMenu() {}, buildFromTemplate: (value) => value },
    shell: {},
    dialog: { showErrorBox: (_title, error) => errors.push(error) },
  };
  const dependencies = {
    electron,
    "node:fs": fakeFs,
    "./mongo.cjs": { findMongod() {} },
    "./setup.cjs": {
      ensureMongo: async () => {
        engineCalls++;
        await engine;
        return { path: "fixture-mongod.exe", version: "8.2.6" };
      },
      assertEngineReplacement() {},
    },
    "./network.cjs": {
      connectionInput: (value) => value,
      validateAddress: async () => "127.0.0.1",
      probeClient: async () => {
        await engine;
      },
    },
  };
  vm.runInNewContext(
    fs.readFileSync(path.join(directory, "main.cjs"), "utf8"),
    {
      require: (name) =>
        Object.hasOwn(dependencies, name)
          ? dependencies[name]
          : name.startsWith(".")
            ? require(path.join(directory, name))
            : require(name),
      __dirname: directory,
      process: {
        platform: "win32",
        env: { LOCALAPPDATA: fixtureRoot },
        argv: [],
        execPath: path.join(fixtureRoot, "application/BigiSchool.exe"),
      },
      Buffer,
      URL,
      setTimeout,
      clearTimeout,
    },
  );
  return {
    ipc,
    states,
    files,
    errors,
    configFile,
    windows,
    release: () => releaseEngine(),
    engineCalls: () => engineCalls,
    worker: () => worker,
  };
}
test("actual main startup automatically prepares a fresh profile, rejects conflicting configuration, then opens registration workspace", async () => {
  const fixture = mainFixture();
  await tick();
  assert.deepEqual(fixture.errors, []);
  assert.equal(fixture.engineCalls(), 1);
  const window = fixture.windows[0];
  const event = {
    sender: window.webContents,
    senderFrame: { url: window.url },
  };
  const configure = fixture.ipc.get("preview:configure");
  assert.equal((await configure(event, { mode: "standalone" })).busy, true);
  fixture.release();
  await tick();
  await tick();
  const worker = fixture.worker();
  assert(worker);
  assert.equal(worker.messages[0].settings.connection.mode, "standalone");
  assert.equal(
    (await configure(event, { mode: "standalone" })).busy,
    true,
    "Remain locked after fork until backend ready",
  );
  assert.equal(worker.messages.length, 1);
  await assert.rejects(
    configure(
      { ...event, senderFrame: { url: "https://untrusted.example.test" } },
      { mode: "standalone" },
    ),
    /Untrusted/,
  );
  worker.emit("message", { type: "ready", origin: "http://127.0.0.1:54321" });
  assert.equal(window.urls.at(-1), "http://127.0.0.1:54321/");
  assert.equal(fixture.states.at(-1).busy, false);
});
test("existing Main Server settings and selected recovery database survive automatic startup", async () => {
  const settings = {
    version: 1,
    database: "school_recovery_" + "b".repeat(24),
    connection: { mode: "server", serverUrl: "https://192.168.1.20:5443" },
    jwtProtected: Buffer.from("fixture-secret").toString("base64"),
  };
  const fixture = mainFixture(settings);
  await tick();
  fixture.release();
  await tick();
  await tick();
  assert.deepEqual(fixture.errors, []);
  assert.equal(
    fixture.worker().messages[0].settings.database,
    settings.database,
  );
  assert.equal(
    fixture.worker().messages[0].settings.connection.serverUrl,
    settings.connection.serverUrl,
  );
  assert.equal(
    JSON.parse(fixture.files.get(fixture.configFile)).database,
    settings.database,
  );
});

test("an existing LAN Client waits for its secure connection without preparing a local database", async () => {
  const settings = {
    version: 1,
    database: "dev_bigi_school_local",
    connection: {
      mode: "client",
      serverUrl: "https://192.168.1.20:5443",
      fingerprint: "fixture-fingerprint",
    },
    jwtProtected: Buffer.from("fixture-secret").toString("base64"),
  };
  const fixture = mainFixture(settings);
  await tick();
  assert.deepEqual(fixture.errors, []);
  assert.equal(fixture.states.at(-1).busy, true);
  assert.equal(fixture.engineCalls(), 0);
  fixture.release();
  await tick();
  await tick();
  assert.equal(
    fixture.windows[0].urls.at(-1),
    settings.connection.serverUrl + "/",
  );
  assert.equal(fixture.states.at(-1).busy, false);
  assert.equal(fixture.worker(), undefined);
});
