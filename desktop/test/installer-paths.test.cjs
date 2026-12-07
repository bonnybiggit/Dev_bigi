const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const root = path.resolve(__dirname, "../..");
const nsisRoot = path.join(root, ".local/electron-builder-cache/nsis-3.0.4.1");
const compilerFolder = fs
  .readdirSync(nsisRoot)
  .map((name) => path.join(nsisRoot, name))
  .find((folder) => fs.existsSync(path.join(folder, "Bin/makensis.exe")));
const compiler = path.join(compilerFolder, "Bin/makensis.exe");
const runRoot = path.join(root, ".local", `installer-paths-unit-${Date.now()}`);
fs.mkdirSync(runRoot, { recursive: true });
const quote = (value) =>
  String(value).replaceAll("$", "$$").replaceAll('"', '$\\"');
function harness(name, existing, explicit, fallback, data, expected) {
  const run = path.join(runRoot, name);
  fs.mkdirSync(run, { recursive: true });
  const output = path.join(run, "guard.exe");
  const include = path.join(root, "desktop/installer/preserve-data.nsh");
  const framework = fs.readFileSync(
    path.join(
      root,
      "node_modules/app-builder-lib/templates/nsis/multiUser.nsh",
    ),
    "utf8",
  );
  const directoryArgument = framework.match(
    /!macro GetDParameter outVar[\s\S]*?!macroend/,
  )[0];
  const resources = path.join(
    root,
    ".local/electron-builder-cache/nsis-resources-3.4.1",
  );
  const plugins = fs
    .readdirSync(resources)
    .map((name) => path.join(resources, name, "plugins/x86-unicode"))
    .find((folder) => fs.existsSync(path.join(folder, "StdUtils.dll")));
  const source = [
    "Unicode true",
    "RequestExecutionLevel user",
    "SilentInstall silent",
    'Name "BigiSchool isolated guard test"',
    '!define PRODUCT_NAME "BigiSchool isolated guard test"',
    `OutFile "${quote(output)}"`,
    `!include "${quote(include)}"`,
    `!addplugindir /x86-unicode "${quote(plugins)}"`,
    `!include "${quote(path.join(root, "node_modules/app-builder-lib/templates/nsis/include/StdUtils.nsh"))}"`,
    directoryArgument,
    "Function .onInit",
    // Exercise the exact production macros with synthetic paths only. The real
    // customInit/installation/uninstaller/registry functions are never inserted.
    "!insertmacro GetDParameter $R0",
    `!insertmacro previewSelectDirectory "${quote(existing)}" "$R0" "${quote(fallback)}"`,
    `GetFullPathName $R0 "${quote(data)}"`,
    'GetFullPathName $R1 "$INSTDIR"',
    'WriteINIStr "$EXEDIR\\path-inputs.ini" "paths" "install" "$INSTDIR"',
    'WriteINIStr "$EXEDIR\\path-inputs.ini" "paths" "fullInstall" "$R1"',
    'WriteINIStr "$EXEDIR\\path-inputs.ini" "paths" "fullData" "$R0"',
    `!insertmacro previewValidateDirectory unit_guard "${quote(data)}"`,
    "FunctionEnd",
    "Section",
    'WriteINIStr "$EXEDIR\\result.ini" "result" "directory" "$INSTDIR"',
    'FileOpen $0 "$EXEDIR\\fixture-target.exe" w',
    'FileWrite $0 "Synthetic shortcut target; never executed"',
    "FileClose $0",
    '!insertmacro previewCreateShortcuts "$EXEDIR\\Synthetic Desktop\\BigiSchool.lnk" "$EXEDIR\\Synthetic Start Menu\\BigiSchool.lnk" "$EXEDIR\\fixture-target.exe"',
    "SectionEnd",
  ].join("\n");
  const script = path.join(run, "guard.nsi");
  fs.writeFileSync(script, source);
  const built = spawnSync(compiler, ["/V2", script], {
    windowsHide: true,
    encoding: "utf8",
    timeout: 30000,
  });
  assert.equal(
    built.status,
    0,
    built.error?.message || built.stdout || built.stderr,
  );
  const checked = spawnSync(output, explicit ? ["/D=" + explicit] : [], {
    windowsHide: true,
    windowsVerbatimArguments: true,
    timeout: 15000,
  });
  if (expected === false) {
    assert.ifError(checked.error);
    assert.equal(
      checked.status,
      2,
      "Unsafe synthetic path must be rejected cleanly by the guard",
    );
    assert(!fs.existsSync(path.join(run, "result.ini")));
  } else {
    assert.equal(checked.status, 0, checked.error?.message);
    const iniBytes = fs.readFileSync(path.join(run, "result.ini"));
    const ini =
      iniBytes[0] === 255
        ? iniBytes.subarray(2).toString("utf16le")
        : iniBytes.toString("utf8");
    assert(ini.includes(expected), ini);
    for (const folder of ["Synthetic Desktop", "Synthetic Start Menu"])
      assert(fs.statSync(path.join(run, folder, "BigiSchool.lnk")).size > 0);
  }
  return run;
}

test(
  "real NSIS path guard selects a safe fresh folder and produces both synthetic shortcuts without host registration",
  { skip: process.platform !== "win32" },
  () => {
    const profile = path.join(runRoot, "Virtual User");
    const data = path.join(profile, "SchoolManagementDesktopPreview");
    const app = path.join(profile, "Programs", "BigiSchool");
    const result = harness("fresh", "", "", app, data, app);
    const payload = JSON.stringify({
      desktop: path.join(result, "Synthetic Desktop/BigiSchool.lnk"),
      menu: path.join(result, "Synthetic Start Menu/BigiSchool.lnk"),
      target: path.join(result, "fixture-target.exe"),
    });
    const script =
      "$p=[Console]::In.ReadToEnd()|ConvertFrom-Json; $w=New-Object -ComObject WScript.Shell; if($w.CreateShortcut($p.desktop).TargetPath -ne $p.target -or $w.CreateShortcut($p.menu).TargetPath -ne $p.target){exit 1}";
    const inspected = spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-EncodedCommand",
        Buffer.from(script, "utf16le").toString("base64"),
      ],
      { windowsHide: true, input: payload, encoding: "utf8", timeout: 15000 },
    );
    assert.equal(inspected.status, 0, inspected.stdout || inspected.stderr);
  },
);
test(
  "registered directories and explicit safe paths are retained; equality, parent, child, casing and trailing-slash overlaps are refused",
  { skip: process.platform !== "win32" },
  () => {
    const profile = path.join(runRoot, "Virtual Unicode School");
    const data = path.join(profile, "SchoolManagementDesktopPreview");
    fs.mkdirSync(data, { recursive: true });
    const sentinel = path.join(data, "retained-school-record.txt");
    fs.writeFileSync(sentinel, "Synthetic sentinel unchanged");
    const fallback = path.join(profile, "Programs/BigiSchool");
    const previous = path.join(profile, "Original Application");
    harness("existing", previous, "", fallback, data, previous);
    const explicit = path.join(profile, "Custom Safe App");
    harness("explicit", previous, explicit, fallback, data, explicit);
    harness("sibling-prefix", data + "-App", "", fallback, data, data + "-App");
    const unsafe = [
      data,
      profile,
      path.join(data, "application"),
      data.toUpperCase(),
      data + "\\",
      path.parse(data).root,
      data + "\\uncreated\\..\\application",
    ];
    for (let index = 0; index < unsafe.length; index++) {
      harness("unsafe-" + index, "", unsafe[index], fallback, data, false);
      assert.equal(
        fs.readFileSync(sentinel, "utf8"),
        "Synthetic sentinel unchanged",
      );
    }
  },
);
test("production NSIS retains dual checks before old-version removal and forces missing shortcuts to be recreated", () => {
  const source = fs.readFileSync(
    path.join(root, "desktop/installer/preserve-data.nsh"),
    "utf8",
  );
  assert.match(source, /previewValidateDirectory init_guard/);
  assert.match(source, /previewValidateDirectory running_guard/);
  assert.match(source, /previewValidateDirectory registered_guard/);
  assert.match(source, /!insertmacro GetDParameter \$R0/);
  assert.match(
    source,
    /!macro customInstallMode[\s\S]*isForceCurrentInstall "1"/,
  );
  assert.match(source, /\$LOCALAPPDATA\\Programs\\\$\{PRODUCT_FILENAME\}/);
  assert.match(source, /!macro customInstall[\s\S]*previewCreateShortcuts/);
  assert.doesNotMatch(source, /RMDir|Delete |Stop-Process|taskkill/);
  const config = require("../electron-builder.config.cjs");
  assert.equal(config.nsis.createDesktopShortcut, "always");
  assert.equal(config.nsis.createStartMenuShortcut, true);
  assert.equal(config.nsis.deleteAppDataOnUninstall, false);
});
