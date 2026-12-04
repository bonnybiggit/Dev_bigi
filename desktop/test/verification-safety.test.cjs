const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { requireDisposableWindows, uninstallSynchronously } = require("../verification-safety.cjs");

test("host verification fails before any installer or registry mutation", () => {
  assert.throws(() => requireDisposableWindows({}), /disposable Windows VM/);
  assert.throws(() => requireDisposableWindows({ SCHOOL_INSTALLER_DISPOSABLE_VM: "YES", LOCALAPPDATA: "C:\\data" }, () => true), /Existing school data/);
});

test("uninstaller waits for the actual NSIS process and rejects incomplete removal", () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "nsis-wait-test-"));
  fs.writeFileSync(path.join(folder, "Uninstall BigiSchool.exe"), "synthetic");
  let called = false;
  uninstallSynchronously(folder, (file, args, options) => {
    called = true;
    assert.equal(file, path.join(folder, "Uninstall BigiSchool.exe"));
    assert.deepEqual(args, ["/S", `_?=${folder}`]);
    assert.equal(options.windowsVerbatimArguments, true);
    return { status: 0 };
  });
  assert(called);
  assert.throws(() => uninstallSynchronously(folder, () => ({ status: null, error: new Error("timeout") })), /did not complete/);
  fs.writeFileSync(path.join(folder, "BigiSchool.exe"), "synthetic");
  assert.throws(() => uninstallSynchronously(folder, () => ({ status: 0 })), /left application files/);
});
