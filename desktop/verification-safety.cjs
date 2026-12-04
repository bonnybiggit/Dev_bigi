const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

// A separate /D and data directory do not isolate NSIS registration, shortcuts,
// or the previous installation. These drills belong in a disposable Windows VM.
function requireDisposableWindows(env = process.env, exists = fs.existsSync) {
  if (env.SCHOOL_INSTALLER_DISPOSABLE_VM !== "YES")
    throw new Error("Installer verification requires a disposable Windows VM; host execution is blocked.");
  if (!env.LOCALAPPDATA || exists(path.join(env.LOCALAPPDATA, "SchoolManagementDesktopPreview")))
    throw new Error("Existing school data detected; installer verification is blocked.");
  const registry = spawnSync("reg.exe", ["query", "HKCU\\Software\\83d9cb2c-c42c-51f1-901f-5973dbfb4695"], { windowsHide: true, encoding: "utf8" });
  // reg query returns 1 for a missing key. Inspection errors fail closed.
  if (registry.error || registry.status !== 1 || !/unable to find/i.test(registry.stderr || ""))
    throw new Error("Existing or unreadable installer registration; use a clean disposable VM.");
}

function uninstallSynchronously(install, run = spawnSync) {
  const name = fs.readdirSync(install).find((entry) => /^Uninstall.*\.exe$/i.test(entry));
  if (!name) throw new Error("NSIS uninstaller missing");
  // _?= disables NSIS's temporary self-copy/child handoff. It must be last,
  // unquoted, so NSIS consumes the complete directory including spaces.
  const result = run(path.join(install, name), ["/S", `_?=${install}`], {
    windowsHide: true, windowsVerbatimArguments: true, timeout: 180000,
  });
  if (result.error || result.status !== 0)
    throw new Error("NSIS uninstall did not complete successfully; retain the VM and evidence.");
  if (fs.existsSync(path.join(install, "BigiSchool.exe")) ||
      fs.existsSync(path.join(install, "School Management Desktop Preview.exe")))
    throw new Error("NSIS uninstall left application files; retain the VM and evidence.");
}
module.exports = { requireDisposableWindows, uninstallSynchronously };
