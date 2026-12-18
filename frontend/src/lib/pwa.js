const dismissedKey = "bigischool.install.dismissed";
const installedKey = "bigischool.install.installed";
const listeners = new Set();
let promptEvent;
let state = "hidden";
let started = false;
let installed = false;
let dismissed = false;

function remembered(key) {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}
function remember(key) {
  try {
    localStorage.setItem(key, "1");
  } catch {
    /* Keep in-memory state. */
  }
}
function publish(value) {
  state = value;
  for (const listener of listeners) listener();
}
export function subscribeInstall(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export const installState = () => state;
export function dismissInstall() {
  dismissed = true;
  remember(dismissedKey);
  if (state === "offer") publish("ready");
}
function markInstalled() {
  installed = true;
  promptEvent = undefined;
  remember(installedKey);
  publish("hidden");
}
export async function requestInstall() {
  if (!promptEvent || installed) return;
  const current = promptEvent;
  promptEvent = undefined;
  dismissInstall();
  publish("manual");
  try {
    await current.prompt();
    const result = await current.userChoice;
    if (result.outcome === "accepted") markInstalled();
  } catch {
    // An expired prompt cannot be reused. Keep manual instructions available.
  }
}

export async function registerWorker(browser) {
  if (
    !browser.isSecureContext ||
    browser.desktopPreview ||
    !browser.navigator.serviceWorker
  )
    return;
  try {
    const registration = await browser.navigator.serviceWorker.register(
      "/sw.js",
      {
        scope: "/",
        updateViaCache: "none",
      },
    );
    // Check long-running windows when they return to the foreground.
    let checked = Date.now();
    browser.addEventListener("focus", () => {
      if (Date.now() - checked < 60 * 60 * 1000) return;
      checked = Date.now();
      registration.update().catch(() => {});
    });
  } catch {
    // A blocked worker must never interrupt sign-in.
  }
}

export function startPwa() {
  if (
    started ||
    window.desktopPreview ||
    !window.isSecureContext ||
    window.top !== window
  )
    return;
  started = true;
  void registerWorker(window);
  const standalone = window.matchMedia(
    "(display-mode: standalone), (display-mode: window-controls-overlay)",
  );
  if (standalone.matches || navigator.standalone) {
    markInstalled();
    return;
  }
  installed = remembered(installedKey);
  dismissed = remembered(dismissedKey);
  if (!installed) publish("manual");
  standalone.addEventListener?.("change", (event) => {
    if (event.matches) markInstalled();
  });
  window.addEventListener("appinstalled", markInstalled);
  window.addEventListener("storage", (event) => {
    if (event.key === installedKey && event.newValue === "1") markInstalled();
    if (event.key === dismissedKey && event.newValue === "1") {
      dismissed = true;
      if (state === "offer") publish("ready");
    }
  });
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    if (
      standalone.matches ||
      navigator.standalone ||
      typeof event.prompt !== "function"
    )
      return;
    // Uninstalling can leave site storage intact. A fresh native offer
    // restores the button without automatically asking the user again.
    if (installed) {
      installed = false;
      dismissInstall();
      try {
        localStorage.removeItem(installedKey);
      } catch {
        // The current native offer remains usable without storage access.
      }
    }
    promptEvent = event;
    publish(dismissed ? "ready" : "offer");
  });
}
