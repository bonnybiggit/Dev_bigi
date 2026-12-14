let initialized = false;
let pending = false;
let status = { busy: true, error: false };
const element = (id) => document.getElementById(id);
function fields() {
  element("address-row").hidden = element("mode").value === "standalone";
  const mode = element("mode").value;
  element("fingerprint-row").hidden = mode !== "client";
  element("fingerprint").required = mode === "client";
  element("server-url").required = mode === "client";
  element("mode-help").textContent =
    mode === "server"
      ? "Keep this PC running. Leave the address blank to detect one private LAN interface, then enable the Private LAN firewall below."
      : mode === "client"
        ? "Use the Main Server address (an IP alone is accepted). Copy its certificate fingerprint directly from the server operator; no database is started on this PC."
        : "School records stay on this PC. Choose Main Server when you want to connect other computers or phones.";
  element("connect-button").textContent =
    mode === "client"
      ? "Verify and connect to Main Server"
      : mode === "server"
        ? "Enable Main Server"
        : "Use this computer only";
}
function controls() {
  const locked = pending || status.busy !== false;
  element("startup").setAttribute("aria-busy", String(locked));
  element("startup-progress").hidden = !locked;
  element("connection-fields").disabled = locked;
  for (const id of [
    "connect-button",
    "retry",
    "choose",
    "configure-firewall",
    "remove-firewall",
    "export-root",
    "export-ios",
  ])
    element(id).disabled = locked;
}
function render(value) {
  if (
    Number.isInteger(value.revision) &&
    value.revision < (status.revision || 0)
  )
    return;
  status = value;
  if (value.branding) {
    document.title = value.branding.productName;
    element("product-name").textContent = value.branding.productName;
    element("company-contact").textContent =
      "Powered by " + value.branding.companyName;
    element("company-contact").href = value.branding.contactUrl;
    document.documentElement.style.setProperty(
      "--brand-navy",
      value.branding.navy,
    );
    document.documentElement.style.setProperty(
      "--brand-gold",
      value.branding.gold,
    );
  }
  element("status").textContent = value.error
    ? "We couldn't finish opening BigiSchool. Your school records are safe. Check your connection and try again."
    : value.message;
  element("error-detail").textContent = value.error ? value.message : "";
  element("error-detail").hidden = !value.error;
  element("actions").hidden = !value.error;
  if (value.busy === false && !value.error)
    element("startup-help").textContent =
      "Your workspace is ready. Use the options below only to change how this computer connects.";
  if (!initialized && value.connection) {
    initialized = true;
    element("mode").value =
      value.connection.mode === "unconfigured"
        ? "standalone"
        : value.connection.mode;
    element("server-url").value = value.connection.serverUrl || "";
    element("fingerprint").value = value.connection.fingerprint || "";
    fields();
  }
  element("firewall-section").hidden = value.connection?.mode !== "server";
  element("choose").hidden = value.connection?.mode === "client";
  element("lan-info").hidden = !value.lan;
  if (value.lan) {
    element("lan-url").textContent = value.lan.serverUrl;
    if (value.lan.qrDataUrl) element("lan-qr").src = value.lan.qrDataUrl;
    element("lan-ready").textContent =
      "Main Server ready on " +
      value.lan.serverUrl +
      ". Use the same school Wi-Fi/LAN.";
    element("lan-fingerprint").value = value.lan.fingerprint;
    element("lan-certificate").textContent =
      "Public certificate: " + value.lan.certificate;
    element("root-fingerprint").value = value.lan.rootFingerprint || "";
  }
  controls();
}
function friendly(error) {
  return String(error.message || error).replace(
    /^Error invoking remote method '[^']+': (?:Error: )?/,
    "",
  );
}
async function perform(work, output = "status") {
  if (pending || status.busy !== false) return;
  pending = true;
  controls();
  try {
    await work();
  } catch (error) {
    element(output).textContent = friendly(error);
  } finally {
    pending = false;
    controls();
  }
}
fields();
controls();
element("mode").addEventListener("change", fields);
element("connection").addEventListener("submit", (event) => {
  event.preventDefault();
  return perform(async () => {
    const result = await window.desktopPreview.configure({
      mode: element("mode").value,
      serverUrl: element("server-url").value,
      fingerprint: element("fingerprint").value,
    });
    if (result?.busy) {
      status = { ...status, busy: true };
      controls();
    }
  });
});
element("retry").addEventListener("click", () =>
  perform(() => window.desktopPreview.retry()),
);
element("choose").addEventListener("click", () =>
  perform(() => window.desktopPreview.chooseMongo()),
);
element("configure-firewall").addEventListener("click", () =>
  perform(async () => {
    element("firewall-status").textContent = "Waiting for Windows approval...";
    element("firewall-status").textContent =
      await window.desktopPreview.configureFirewall();
  }, "firewall-status"),
);
element("remove-firewall").addEventListener("click", () =>
  perform(async () => {
    element("remove-firewall-status").textContent =
      await window.desktopPreview.removeFirewall();
  }, "remove-firewall-status"),
);
element("export-root").addEventListener("click", () =>
  perform(async () => {
    const result = await window.desktopPreview.exportRoot();
    if (result)
      element("root-export").textContent =
        "Public root exported: " +
        result.path +
        ". SHA-256: " +
        result.fingerprint;
  }, "root-export"),
);
element("export-ios").addEventListener("click", () =>
  perform(async () => {
    const result = await window.desktopPreview.exportRoot("ios");
    if (result)
      element("root-export").textContent =
        "Public certificate profile exported: " +
        result.path +
        ". SHA-256: " +
        result.fingerprint;
  }, "root-export"),
);
window.desktopPreview.onStatus(render);
window.desktopPreview
  .status()
  .then(render)
  .catch((error) =>
    render({ busy: false, error: true, message: friendly(error) }),
  );
