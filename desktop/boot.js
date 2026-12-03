let initialized = false;
let busy = false;
function fields() {
  const mode = document.getElementById("mode").value;
  document.getElementById("address-row").hidden = mode === "standalone";
  document.getElementById("fingerprint-row").hidden = mode !== "client";
}
const render = (value) => {
  if (value.branding) {
    document.title = value.branding.productName;
    document.getElementById("product-name").textContent =
      value.branding.productName;
    const contact = document.getElementById("company-contact");
    contact.textContent = `Powered by ${value.branding.companyName}`;
    contact.href = value.branding.contactUrl;
    document.documentElement.style.setProperty(
      "--brand-navy",
      value.branding.navy,
    );
    document.documentElement.style.setProperty(
      "--brand-gold",
      value.branding.gold,
    );
  }
  document.getElementById("firewall-section").hidden =
    value.connection?.mode !== "server";
  document.getElementById("status").textContent = value.message;
  document.getElementById("actions").hidden = !value.error;
  if (!initialized && value.connection) {
    initialized = true;
    document.getElementById("mode").value =
      value.connection.mode === "unconfigured"
        ? "standalone"
        : value.connection.mode;
    document.getElementById("server-url").value =
      value.connection.serverUrl || "";
    document.getElementById("fingerprint").value =
      value.connection.fingerprint || "";
    fields();
  }
  document.getElementById("lan-info").hidden = !value.lan;
  if (value.lan) {
    document.getElementById("lan-url").textContent = value.lan.serverUrl;
    document.getElementById("lan-fingerprint").value = value.lan.fingerprint;
    document.getElementById("lan-certificate").textContent =
      "Public certificate: " + value.lan.certificate;
    document.getElementById("root-fingerprint").value =
      value.lan.rootFingerprint || "";
  }
};
document.getElementById("export-root").addEventListener("click", async () => {
  try {
    const result = await window.desktopPreview.exportRoot();
    if (result)
      document.getElementById("root-export").textContent =
        `Verified public root exported: ${result.path}. SHA-256: ${result.fingerprint}`;
  } catch (error) {
    document.getElementById("root-export").textContent = error.message;
  }
});
fields();
document.getElementById("mode").addEventListener("change", fields);
document
  .getElementById("connection")
  .addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    busy = true;
    const button = event.target.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      await window.desktopPreview.configure({
        mode: document.getElementById("mode").value,
        serverUrl: document.getElementById("server-url").value,
        fingerprint: document.getElementById("fingerprint").value,
      });
    } catch (error) {
      document.getElementById("status").textContent = error.message;
    } finally {
      busy = false;
      button.disabled = false;
    }
  });
document
  .getElementById("configure-firewall")
  .addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    document.getElementById("firewall-status").textContent =
      "Waiting for Windows administrator approval...";
    try {
      document.getElementById("firewall-status").textContent =
        await window.desktopPreview.configureFirewall();
    } catch (error) {
      document.getElementById("firewall-status").textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
document
  .getElementById("remove-firewall")
  .addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      document.getElementById("remove-firewall-status").textContent =
        await window.desktopPreview.removeFirewall();
    } catch (error) {
      document.getElementById("remove-firewall-status").textContent =
        error.message;
    } finally {
      button.disabled = false;
    }
  });
window.desktopPreview.status().then(render);
window.desktopPreview.onStatus(render);
document
  .getElementById("retry")
  .addEventListener("click", () => window.desktopPreview.retry());
document
  .getElementById("choose")
  .addEventListener("click", () => window.desktopPreview.chooseMongo());
