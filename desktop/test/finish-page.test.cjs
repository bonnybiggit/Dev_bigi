const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

test(
  "NSIS finish-page preprocessing offers both checked options without building or running an installer",
  { skip: process.platform !== "win32" },
  () => {
    const root = path.resolve(__dirname, "../..");
    const cache = path.join(root, ".local/electron-builder-cache");
    const nsis = fs
      .readdirSync(path.join(cache, "nsis-3.0.4.1"))
      .map((name) => path.join(cache, "nsis-3.0.4.1", name))
      .find((folder) => fs.existsSync(path.join(folder, "Bin/makensis.exe")));
    const plugins = fs
      .readdirSync(path.join(cache, "nsis-resources-3.4.1"))
      .map((name) =>
        path.join(cache, "nsis-resources-3.4.1", name, "plugins/x86-unicode"),
      )
      .find((folder) => fs.existsSync(path.join(folder, "StdUtils.dll")));
    const run = path.join(
      root,
      ".local",
      "finish-page-preprocess-" + Date.now(),
    );
    fs.mkdirSync(run);
    const quote = (value) =>
      value.replaceAll("$", "$$").replaceAll('"', '$\\"');
    const output = path.join(run, "never-built.exe");
    assert(
      fs
        .readFileSync(path.join(plugins, "StdUtils.dll"))
        .includes(Buffer.from("ExecShellAsUser")),
    );
    assert(
      fs
        .readFileSync(path.join(plugins, "WinShell.dll"))
        .includes(Buffer.from("SetLnkAUMI")),
    );
    // /PPO cannot resolve native plugin dispatch. Keep the exact production
    // page/checkbox logic and replace only plugin calls with inert instructions.
    const include = path.join(run, "finish-page-source.nsh");
    fs.writeFileSync(
      include,
      fs
        .readFileSync(
          path.join(root, "desktop/installer/preserve-data.nsh"),
          "utf8",
        )
        .replace(
          /^\s*(?:\$\{StdUtils\.ExecShellAsUser\}|WinShell::[^\r\n]*|System::[^\r\n]*)[^\r\n]*/gm,
          "  Nop",
        ),
    );
    const script = [
      "Unicode true",
      'Name "Finish page test only"',
      'OutFile "' + quote(output) + '"',
      "RequestExecutionLevel user",
      '!include "MUI2.nsh"',
      '!addplugindir /x86-unicode "' + quote(plugins) + '"',
      '!include "' +
        quote(
          path.join(
            root,
            "node_modules/app-builder-lib/templates/nsis/include/StdUtils.nsh",
          ),
        ) +
        '"',
      '!define PRODUCT_NAME "BigiSchool"',
      '!define APP_ID "org.test.never-installed"',
      '!define APP_EXECUTABLE_FILENAME "never-run.exe"',
      '!define isUpdated "1 == 0"',
      "Var newDesktopLink",
      '!include "' + quote(include) + '"',
      "!insertmacro customFinishPage",
      '!insertmacro MUI_LANGUAGE "English"',
      "Section",
      "SectionEnd",
    ].join("\n");
    const file = path.join(run, "finish-page.nsi");
    fs.writeFileSync(file, script);
    const preprocessed = spawnSync(
      path.join(nsis, "Bin/makensis.exe"),
      ["/PPO", file],
      {
        windowsHide: true,
        encoding: "utf8",
        maxBuffer: 4 * 1024 * 1024,
        timeout: 30000,
      },
    );
    assert.equal(
      preprocessed.status,
      0,
      preprocessed.stderr || preprocessed.error?.message,
    );
    assert.match(preprocessed.stdout, /Launch BigiSchool now/);
    assert.match(preprocessed.stdout, /Create desktop shortcut/);
    assert.match(
      preprocessed.stdout,
      /SendMessage \$mui\.FinishPage\.Run .* 1 0/,
    );
    assert.match(
      preprocessed.stdout,
      /SendMessage \$mui\.FinishPage\.ShowReadme .* 1 0/,
    );
    assert.equal(
      fs.existsSync(output),
      false,
      "Preprocessing must not produce a binary",
    );
    const config = require("../electron-builder.config.cjs");
    assert.equal(config.nsis.runAfterFinish, true);
    assert.equal(config.nsis.deleteAppDataOnUninstall, false);
  },
);
