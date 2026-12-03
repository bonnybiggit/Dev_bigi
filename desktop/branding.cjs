const brand = require("../branding/brand.json");
const { pathToFileURL } = require("node:url");
const path = require("node:path");
const fs = require("node:fs");
const iconFileUrl = pathToFileURL(
  path.join(__dirname, "../branding/icon.svg"),
).href;
function openCompanyContact(url, shell) {
  if (url !== brand.contactUrl) return false;
  // Only the configured HTTPS company contact can leave the desktop sandbox.
  const target = new URL(url);
  if (target.protocol !== "https:" || target.username || target.password)
    return false;
  Promise.resolve(shell.openExternal(url)).catch(() => {});
  return true;
}
function installedExecutable(folder) {
  const current = path.join(folder, `${brand.productName}.exe`);
  const legacy = path.join(
    folder,
    `${brand.compatibility.legacyExecutableName}.exe`,
  );
  return fs.existsSync(current) || !fs.existsSync(legacy) ? current : legacy;
}
function releaseInstaller(root) {
  const current = path.join(root, "release", `${brand.productName}.exe`);
  const legacy = path.join(root, "release", "setup.exe");
  return fs.existsSync(current) || !fs.existsSync(legacy) ? current : legacy;
}
module.exports = {
  brand,
  openCompanyContact,
  iconFileUrl,
  installedExecutable,
  releaseInstaller,
};
