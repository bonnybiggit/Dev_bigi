const {
  app,
  BrowserWindow,
  session,
  utilityProcess,
  ipcMain,
  dialog,
  safeStorage,
  Menu,
  shell,
} = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { randomBytes } = require("node:crypto");
const http = require("node:http");
const { childEnvironment } = require("./environment.cjs");
const { locationPermission } = require("./location.cjs");
const locationConsent = locationPermission();
const { brand, openCompanyContact, iconFileUrl } = require("./branding.cjs");
app.setName(brand.productName);
if (process.platform === "win32")
  app.setAppUserModelId(brand.compatibility.appId);
const { findMongod } = require("./mongo.cjs");
const {
  ensureMongo,
  configureFirewall,
  removeFirewall,
  assertEngineReplacement,
} = require("./setup.cjs");
const {
  connectionInput,
  validateAddress,
  certificateMatches,
  probeClient,
} = require("./network.cjs");
const verify = process.argv.includes("--preview-verify");
if (!verify) app.commandLine.removeSwitch("remote-debugging-port");
app.commandLine.appendSwitch("disable-background-networking");
const supplied = process.argv
  .find((a) => a.startsWith("--preview-data-dir="))
  ?.slice("--preview-data-dir=".length);
const root = path.resolve(
  supplied ||
    path.join(
      process.env.LOCALAPPDATA || app.getPath("appData"),
      brand.compatibility.dataDirectory,
    ),
);
if (
  app.isPackaged &&
  (root.toLowerCase() === path.dirname(process.execPath).toLowerCase() ||
    root
      .toLowerCase()
      .startsWith(path.dirname(process.execPath).toLowerCase() + path.sep) ||
    path
      .dirname(process.execPath)
      .toLowerCase()
      .startsWith(root.toLowerCase() + path.sep))
)
  throw new Error(
    "School data cannot be placed inside the installation folder.",
  );
fs.mkdirSync(root, { recursive: true });
app.setPath("userData", root);
app.setPath("sessionData", path.join(root, "browser"));
const bootFile = path.join(__dirname, "boot.html"),
  bootURL = pathToFileURL(bootFile).href;
const configFile = path.join(root, "installation.json");
let window,
  child,
  origin = "",
  token = "",
  state = {
    message: "Starting your school installation...",
    error: false,
    busy: true,
    revision: 0,
    branding: brand,
  },
  settings,
  starting = false,
  initializing = false,
  quitting = false,
  restarting = false;
let setupBusy = false;
let updateBusy = false;
async function softwareUpdate() {
  if (updateBusy || !window) return;
  updateBusy = true;
  try {
    const updates = require("./updates.cjs");
    const config = await updates.readUpdateConfig();
    if (!config) {
      await dialog.showMessageBox(window, {
        type: "info",
        message: "Secure software updates are not configured for this release.",
        detail:
          "Contact Bigi Technologies for a trusted release. School records and offline/LAN access are unaffected.",
      });
      return;
    }
    const version = app.getVersion();
    const signed = await updates.checkUpdate(config, version);
    const next = await updates.verifyManifest(signed, config, version);
    const decision = await dialog.showMessageBox(window, {
      type: "question",
      message: `Download BigiSchool ${next.version}?`,
      detail:
        "The signed release, file checksum and Windows publisher certificate will be verified. Installation is manual: create a backup and close BigiSchool before running the verified installer. School data and MongoDB are not changed by downloading.",
      buttons: ["Cancel", "Download verified update"],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    if (decision.response !== 1) return;
    const saved = await dialog.showSaveDialog(window, {
      title: "Save a new verified BigiSchool installer",
      defaultPath: path.join(
        app.getPath("downloads"),
        `BigiSchool-${next.version}.exe`,
      ),
      filters: [{ name: "Windows installer", extensions: ["exe"] }],
    });
    if (saved.canceled || !saved.filePath) return;
    await updates.downloadUpdate(signed, config, version, saved.filePath);
    await dialog.showMessageBox(window, {
      type: "info",
      message: "Verified update saved.",
      detail:
        "Create a current encrypted backup, close BigiSchool, then run the saved installer. Keep the existing school data directory and MongoDB release series. The application has not installed or launched the update.",
    });
  } catch (error) {
    await dialog.showMessageBox(window, {
      type: "warning",
      message: "Software update was not completed.",
      detail:
        error.message +
        "\nSchool records and offline/LAN access are unaffected. Try again when connected or contact Bigi Technologies.",
    });
  } finally {
    updateBusy = false;
  }
}
let clientRetry,
  loadingClient = false,
  lanInfo;
function saveSettings(value) {
  fs.writeFileSync(configFile + ".next", JSON.stringify(value, null, 2), {
    mode: 0o600,
  });
  fs.renameSync(configFile + ".next", configFile);
}
const log = (message) => {
  fs.mkdirSync(path.join(root, "logs"), { recursive: true });
  fs.appendFileSync(
    path.join(root, "logs", "desktop.log"),
    `${new Date().toISOString()} ${message}\n`,
  );
};
function broadcast(message, error = false) {
  state = {
    message,
    error,
    busy: starting || initializing || restarting || setupBusy || loadingClient,
    revision: state.revision + 1,
    version: app.getVersion(),
    connection: settings?.connection || { mode: "standalone" },
    lan: lanInfo,
    branding: brand,
  };
  log(message);
  if (window && !window.isDestroyed())
    window.webContents.send("preview:status-update", state);
}
function sender(event) {
  const url = event.senderFrame?.url;
  if (
    event.sender !== window?.webContents ||
    !(url === bootURL || (origin && new URL(url).origin === origin))
  )
    throw new Error("Untrusted desktop request.");
}
function readSettings() {
  if (!safeStorage.isEncryptionAvailable())
    throw new Error(
      `Windows user-key protection is unavailable. ${brand.productName} will not store unprotected signing secrets.`,
    );
  if (fs.existsSync(configFile)) {
    const value = JSON.parse(fs.readFileSync(configFile, "utf8"));
    if (
      value.version !== 1 ||
      !/^dev_bigi_school_local$|^school_recovery_[a-f0-9]{24}$/.test(
        value.database,
      )
    )
      throw new Error(
        "Invalid persistent installation settings. Data was left unchanged.",
      );
    value.connection ||= { mode: "standalone" };
    if (value.connection.mode === "unconfigured") {
      value.connection = { mode: "standalone" };
      saveSettings(value);
    }
    if (value.connection.mode !== "unconfigured")
      value.connection = connectionInput(value.connection);
    return value;
  }
  const value = {
    version: 1,
    connection: { mode: "standalone" },
    database: "dev_bigi_school_local",
    jwtProtected: safeStorage
      .encryptString(randomBytes(48).toString("hex"))
      .toString("base64"),
  };
  fs.writeFileSync(configFile, JSON.stringify(value, null, 2), {
    flag: "wx",
    mode: 0o600,
  });
  return value;
}
async function stopChild() {
  if (!child) return;
  const processToStop = child;
  await new Promise((resolve) => {
    processToStop.once("exit", resolve);
    processToStop.postMessage({ type: "shutdown" });
  });
  if (child === processToStop) child = null;
}
async function start() {
  if (starting || initializing || child) return;
  starting = true;
  initializing = true;
  try {
    settings = readSettings();
    broadcast(
      "Preparing your school workspace. This may take a few minutes...",
    );
    clearTimeout(clientRetry);
    if (settings.connection.mode === "unconfigured") {
      broadcast("Choose how this PC will connect to your school.");
      return;
    }
    await validateAddress(settings.connection);
    if (settings.connection.mode === "client") {
      origin = settings.connection.serverUrl;
      token = "";
      broadcast("Connecting securely to the Main Server...");
      await connectClient();
      return;
    }
    if (!settings.securityProtected) {
      settings.securityProtected = safeStorage
        .encryptString(
          JSON.stringify({
            adminPassword: randomBytes(48).toString("hex"),
            appPassword: randomBytes(48).toString("hex"),
            tlsPassword: randomBytes(48).toString("hex"),
          }),
        )
        .toString("base64");
      saveSettings(settings);
    }
    const security = JSON.parse(
      safeStorage.decryptString(
        Buffer.from(settings.securityProtected, "base64"),
      ),
    );
    const mongo = await ensureMongo(settings, root, { progress: broadcast });
    assertEngineReplacement(
      settings,
      mongo,
      fs.existsSync(path.join(root, "mongodb", "data")),
    );
    settings.mongod = mongo.path;
    settings.mongoVersion = mongo.version;
    saveSettings(settings);
    token = randomBytes(32).toString("hex");
    broadcast("Opening your school workspace...");
    const worker = utilityProcess.fork(
      path.join(__dirname, "runtime.cjs"),
      [],
      {
        env: childEnvironment(),
        stdio: "pipe",
        serviceName: "School Local Backend",
      },
    );
    child = worker;
    worker.stdout?.on("data", () => {});
    worker.stderr?.on("data", () =>
      log("Local backend emitted a diagnostic; no request data was recorded."),
    );
    worker.on("message", (message) => {
      if (message.type === "progress") broadcast(message.message);
      else if (message.type === "error") {
        initializing = false;
        broadcast(message.message, true);
        if (
          window &&
          !window.isDestroyed() &&
          window.webContents.getURL() !== bootURL
        )
          window.loadFile(bootFile);
      } else if (message.type === "ready") {
        initializing = false;
        origin = message.origin;
        lanInfo = message.lan;
        broadcast(
          lanInfo
            ? `Main Server ready: ${lanInfo.serverUrl}`
            : "School workspace ready.",
        );
        if (window && !window.isDestroyed() && !quitting)
          window.loadURL(origin + "/");
      }
    });
    worker.once("exit", (code) => {
      initializing = false;
      if (child === worker) child = null;
      origin = "";
      if (!quitting && !restarting && code !== 0) {
        broadcast(
          "The local backend stopped unexpectedly. Your data has been retained. Retry startup.",
          true,
        );
        window?.loadFile(bootFile);
      }
    });
    worker.postMessage({
      type: "start",
      settings: {
        root,
        connection: settings.connection,
        mongoCredentials: {
          adminPassword: security.adminPassword,
          appPassword: security.appPassword,
        },
        tlsPassword: security.tlsPassword,
        database: settings.database,
        mongod: settings.mongod,
        jwt: safeStorage.decryptString(
          Buffer.from(settings.jwtProtected, "base64"),
        ),
        token,
      },
    });
  } catch (error) {
    initializing = false;
    broadcast(error.message, true);
  } finally {
    starting = false;
    broadcast(state.message, state.error);
  }
}
async function connectClient() {
  if (quitting || settings?.connection.mode !== "client" || loadingClient)
    return;
  loadingClient = true;
  broadcast("Connecting to your school server...");
  try {
    await probeClient(settings.connection);
    initializing = false;
    origin = settings.connection.serverUrl;
    await window.loadURL(origin + "/");
    broadcast("Connected to the Main Server.");
  } catch {
    initializing = false;
    broadcast(
      "Main Server unavailable or its certificate does not match. Check the address, fingerprint and LAN connection. Retrying in 5 seconds...",
      true,
    );
    if (!quitting) await window.loadFile(bootFile);
    clientRetry = setTimeout(connectClient, 5000);
  } finally {
    loadingClient = false;
    broadcast(state.message, state.error);
  }
}
async function localRequest(route, body) {
  const cookies = await session.defaultSession.cookies.get({
    url: origin,
    name: "dev_bigi_session",
  });
  return new Promise((resolve, reject) => {
    try {
      const bytes = Buffer.from(JSON.stringify(body));
      const request = http.request(
        origin + route,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "content-length": bytes.length,
            "x-desktop-token": token,
            origin,
            cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; "),
          },
        },
        (response) => {
          let text = "";
          response.on("data", (data) => {
            text += data;
          });
          response.on("end", () => {
            const data = JSON.parse(text);
            response.statusCode === 200
              ? resolve(data)
              : reject(
                  new Error(data.message || "Desktop authorization failed."),
                );
          });
        },
      );
      request.on("error", reject);
      request.end(bytes);
    } catch (error) {
      reject(error);
    }
  });
}
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    window?.show();
    window?.focus();
  });
  app
    .whenReady()
    .then(async () => {
      Menu.setApplicationMenu(
        Menu.buildFromTemplate([
          {
            label: "Application",
            submenu: [
              { label: "Check for secure updates", click: softwareUpdate },
              { role: "quit" },
            ],
          },
          {
            label: "Connection settings",
            click: () => window?.loadFile(bootFile),
          },
          {
            label: "Edit",
            submenu: [
              { role: "undo" },
              { role: "redo" },
              { type: "separator" },
              { role: "cut" },
              { role: "copy" },
              { role: "paste" },
              { role: "selectAll" },
            ],
          },
          {
            label: "View",
            submenu: [
              { role: "reload" },
              { role: "resetZoom" },
              { role: "zoomIn" },
              { role: "zoomOut" },
            ],
          },
        ]),
      );
      const ses = session.defaultSession;
      ipcMain.handle("preview:export-root", async (event, format = "cer") => {
        sender(event);
        if (
          event.senderFrame.url !== bootURL ||
          settings?.connection.mode !== "server" ||
          !lanInfo?.rootCertificate
        )
          throw new Error(
            "Root export is available only in Main Server connection settings.",
          );
        if (!["cer", "ios"].includes(format))
          throw new Error("Choose a public certificate export format.");
        const result = await dialog.showSaveDialog(window, {
          title: "Export public LAN root certificate",
          defaultPath:
            format === "ios"
              ? "School-LAN-Root.mobileconfig"
              : "School-LAN-Root.cer",
          filters: [
            {
              name:
                format === "ios"
                  ? "iPhone/iPad certificate profile"
                  : "Public root certificate",
              extensions: [format === "ios" ? "mobileconfig" : "cer"],
            },
          ],
        });
        if (result.canceled) return null;
        const destination = path.resolve(result.filePath);
        if (destination.toLowerCase().startsWith(root.toLowerCase() + path.sep))
          throw new Error(
            "Choose an export location outside the persistent school data folder.",
          );
        return require("./tls.cjs").exportRootCertificate(
          lanInfo.rootCertificate,
          destination,
          lanInfo.rootFingerprint,
        );
      });
      ses.setCertificateVerifyProc((request, callback) => {
        const connection = settings?.connection;
        if (
          connection?.mode === "client" &&
          request.hostname === new URL(connection.serverUrl).hostname
        )
          return callback(
            certificateMatches(
              request.certificate.data,
              request.hostname,
              connection.fingerprint,
            )
              ? 0
              : -2,
          );
        callback(-3);
      });
      ses.setPermissionRequestHandler(
        (contents, permission, callback, details) =>
          callback(
            locationConsent.allows(
              contents,
              permission,
              details.requestingUrl || contents.getURL(),
            ),
          ),
      );
      ses.setPermissionCheckHandler((contents, permission, requestingOrigin) =>
        locationConsent.allows(contents, permission, requestingOrigin),
      );
      ses.webRequest.onBeforeRequest(
        { urls: ["<all_urls>"] },
        (details, callback) => {
          const url = details.url;
          const local = origin && new URL(url).origin === origin;
          const boot =
            url === bootURL ||
            url === iconFileUrl ||
            url === pathToFileURL(path.join(__dirname, "boot.js")).href;
          callback({ cancel: !local && !boot && !url.startsWith("devtools:") });
        },
      );
      ses.webRequest.onBeforeSendHeaders(
        { urls: ["http://127.0.0.1/*"] },
        (details, callback) => {
          if (origin && new URL(details.url).origin === origin)
            details.requestHeaders["X-Desktop-Token"] = token;
          callback({ requestHeaders: details.requestHeaders });
        },
      );
      ses.on("will-download", (_event, item) => {
        if (verify) {
          const folder = path.join(root, "verification-downloads");
          fs.mkdirSync(folder, { recursive: true });
          item.setSavePath(
            path.join(folder, path.basename(item.getFilename())),
          );
        }
      });
      window = new BrowserWindow({
        title: brand.productName,
        icon: path.join(__dirname, "../branding/icon.ico"),
        width: 1280,
        height: 900,
        minWidth: 760,
        minHeight: 600,
        show: false,
        webPreferences: {
          preload: path.join(__dirname, "preload.cjs"),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          webSecurity: true,
          webviewTag: false,
          allowRunningInsecureContent: false,
          backgroundThrottling: !verify,
        },
      });
      const trustedPage = () => {
        const url = window.webContents.getURL();
        return url === bootURL || (origin && new URL(url).origin === origin);
      };
      window.webContents.setWindowOpenHandler(({ url }) => {
        if (trustedPage()) openCompanyContact(url, shell);
        return { action: "deny" };
      });
      window.webContents.on(
        "did-fail-load",
        (_event, code, _description, _url, mainFrame) => {
          if (
            mainFrame &&
            code !== -3 &&
            settings?.connection.mode === "client" &&
            !loadingClient &&
            !quitting
          ) {
            clearTimeout(clientRetry);
            broadcast("Connection lost. Retrying the Main Server...", true);
            window.loadFile(bootFile);
            clientRetry = setTimeout(connectClient, 5000);
          }
        },
      );
      window.webContents.on("will-navigate", (event, url) => {
        locationConsent.clear();
        if (url === brand.contactUrl) {
          event.preventDefault();
          if (trustedPage()) openCompanyContact(url, shell);
          return;
        }
        if (!(url === bootURL || (origin && new URL(url).origin === origin)))
          event.preventDefault();
      });
      window.once("ready-to-show", () => {
        if (!verify) window.show();
      });
      ipcMain.handle("preview:open-connection", (event) => {
        sender(event);
        return window.loadFile(bootFile);
      });
      ipcMain.handle("preview:status", (event) => {
        sender(event);
        return state;
      });
      ipcMain.handle("preview:location-consent", async (event) => {
        sender(event);
        if (!origin || new URL(event.senderFrame.url).origin !== origin)
          return false;
        const response = await dialog.showMessageBox(window, {
          type: "question",
          title: `${brand.productName} location consent`,
          message: "Allow a one-time approximate location request?",
          detail:
            "Your device/browser provider may use network services. BigiSchool matches a nearby council offline and does not save coordinates. Review the suggestion before applying it.",
          buttons: ["Allow once", "Cancel"],
          defaultId: 1,
          cancelId: 1,
          noLink: true,
        });
        if (
          response.response !== 0 ||
          new URL(window.webContents.getURL()).origin !== origin
        )
          return false;
        locationConsent.grant(window.webContents, origin);
        return true;
      });
      ipcMain.handle("preview:location-end", (event) => {
        sender(event);
        locationConsent.clear();
      });
      ipcMain.handle("preview:firewall", async (event, remove) => {
        sender(event);
        if (
          event.senderFrame.url !== bootURL ||
          starting ||
          initializing ||
          restarting ||
          setupBusy
        )
          throw new Error(
            "Open local Connection settings after startup to configure the firewall.",
          );
        setupBusy = true;
        broadcast("Updating private school network access...");
        try {
          return await (remove === true
            ? removeFirewall(root, process.execPath)
            : configureFirewall(readSettings(), root, process.execPath));
        } finally {
          setupBusy = false;
          broadcast(state.message, state.error);
        }
      });
      ipcMain.handle("preview:configure", async (event, value) => {
        sender(event);
        if (event.senderFrame.url !== bootURL)
          throw new Error(
            "Open Connection settings locally to change this PC's mode.",
          );
        if (
          starting ||
          initializing ||
          restarting ||
          setupBusy ||
          loadingClient
        )
          return { busy: true };
        const connection = connectionInput(value);
        setupBusy = true;
        broadcast(
          "Updating your connection. Your school records are retained...",
        );
        try {
          await validateAddress(connection);
          clearTimeout(clientRetry);
          restarting = true;
          await stopChild();
          settings = readSettings();
          settings.connection = connection;
          saveSettings(settings);
          origin = "";
          token = "";
          lanInfo = undefined;
          restarting = false;
          // Do not await navigation: the boot renderer is replaced by the workspace.
          start();
          return true;
        } finally {
          setupBusy = false;
          restarting = false;
          broadcast(state.message, state.error);
        }
      });
      ipcMain.handle("preview:retry", async (event) => {
        sender(event);
        if (
          event.senderFrame.url !== bootURL ||
          starting ||
          initializing ||
          restarting ||
          setupBusy
        )
          throw new Error(
            "Wait for setup, then retry from local Connection settings.",
          );
        if (child) {
          restarting = true;
          await stopChild();
          restarting = false;
        }
        await start();
      });
      ipcMain.handle("preview:choose-mongo", async (event) => {
        sender(event);
        if (
          event.senderFrame.url !== bootURL ||
          starting ||
          initializing ||
          restarting ||
          setupBusy ||
          settings?.connection.mode === "client"
        )
          throw new Error(
            "MongoDB selection is available only on the local server.",
          );
        setupBusy = true;
        try {
          const result = await dialog.showOpenDialog(window, {
            properties: ["openFile"],
            filters: [{ name: "MongoDB Server", extensions: ["exe"] }],
          });
          if (!result.canceled) {
            const found = findMongod(result.filePaths[0]);
            settings = readSettings();
            assertEngineReplacement(
              settings,
              found,
              fs.existsSync(path.join(root, "mongodb", "data")),
            );
            settings.mongod = found.path;
            settings.mongoVersion = found.version;
            saveSettings(settings);
            await start();
          }
        } finally {
          setupBusy = false;
          broadcast(state.message, state.error);
        }
      });
      ipcMain.handle("preview:activate-recovery", async (event, value) => {
        sender(event);
        if (
          settings?.connection.mode === "client" ||
          !origin ||
          typeof value?.password !== "string" ||
          value.password.length < 1 ||
          value.password.length > 72 ||
          !/^school_recovery_[a-f0-9]{24}$/.test(value.database || "")
        )
          throw new Error("Invalid recovery activation request.");
        await localRequest("/api/desktop/activate-recovery", value);
        restarting = true;
        await window.loadFile(bootFile);
        await stopChild();
        settings.database = value.database;
        saveSettings(settings);
        restarting = false;
        await start();
        return true;
      });
      await window.loadFile(bootFile);
      await start();
    })
    .catch((error) => {
      log(error.message);
      dialog.showErrorBox(`${brand.productName} startup failed`, error.message);
      app.quit();
    });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", (event) => {
    if (quitting) return;
    event.preventDefault();
    quitting = true;
    clearTimeout(clientRetry);
    broadcast("Finishing local operations and safely closing MongoDB...");
    stopChild().finally(() => app.exit(0));
  });
}
