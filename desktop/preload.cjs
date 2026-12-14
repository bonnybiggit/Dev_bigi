const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld(
  "desktopPreview",
  Object.freeze({
    isDesktop: true,
    status: () => ipcRenderer.invoke("preview:status"),
    consentLocation: () => ipcRenderer.invoke("preview:location-consent"),
    endLocation: () => ipcRenderer.invoke("preview:location-end"),
    retry: () => ipcRenderer.invoke("preview:retry"),
    chooseMongo: () => ipcRenderer.invoke("preview:choose-mongo"),
    configureFirewall: () => ipcRenderer.invoke("preview:firewall"),
    removeFirewall: () => ipcRenderer.invoke("preview:firewall", true),
    configure: (connection) =>
      ipcRenderer.invoke("preview:configure", connection),
    openConnection: () => ipcRenderer.invoke("preview:open-connection"),
    exportRoot: (format = "cer") =>
      ipcRenderer.invoke("preview:export-root", format),
    activateRecovery: (database, password) =>
      ipcRenderer.invoke("preview:activate-recovery", { database, password }),
    onStatus: (callback) => {
      const listener = (_event, value) => callback(value);
      ipcRenderer.on("preview:status-update", listener);
      return () =>
        ipcRenderer.removeListener("preview:status-update", listener);
    },
  }),
);
