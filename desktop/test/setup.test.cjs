const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const {
  ensureMongo,
  configureFirewall,
  removeFirewall,
  assertEngineReplacement,
  firewallScript,
  installScript,
  powershell,
} = require("../setup.cjs");
const { findMongod } = require("../mongo.cjs");
const root = path.resolve(__dirname, "../../.local/setup-test-profile");
const executable = path.resolve(__dirname, "../school's app.exe");
const server = {
  connection: { mode: "server", serverUrl: "https://192.168.1.20:5443" },
};
const absent = () => {
  throw new Error("missing");
};
const decode = (args) => Buffer.from(args.at(-1), "base64").toString("utf16le");
function inner(script) {
  return Buffer.from(
    script.match(/-EncodedCommand ([A-Za-z0-9+/=]+)'/)[1],
    "base64",
  ).toString("utf16le");
}

test("LAN client skips database discovery and all prerequisite installation", async () => {
  assert.equal(
    await ensureMongo({ connection: { mode: "client" } }, root, {
      find: () => assert.fail(),
      run: () => assert.fail(),
    }),
    null,
  );
});
test("existing engine is reused without setup or profile writes", async () => {
  const found = { path: "original mongod.exe", version: "8.2.0" };
  assert.equal(
    await ensureMongo({ ...server, mongod: found.path }, root, {
      find: (preferred) => {
        assert.equal(preferred, found.path);
        return found;
      },
      run: () => assert.fail(),
    }),
    found,
  );
});
test("missing selected engine never falls back to another installed MongoDB", () => {
  assert.throws(
    () => findMongod(path.join(root, "missing", "mongod.exe")),
    /MongoDB Server/,
  );
});
test("existing data and missing saved engines block automatic installation", async () => {
  for (const settings of [server, { ...server, mongod: "missing.exe" }]) {
    await assert.rejects(
      ensureMongo(settings, root, {
        find: absent,
        exists: (p) => {
          assert.equal(p, path.join(root, "mongodb", "data"));
          return true;
        },
        run: () => assert.fail(),
      }),
      /automatic engine replacement is disabled/,
    );
  }
});
test("fresh Windows server installs prerequisites then verifies discovered engine", async () => {
  let finds = 0,
    runs = 0,
    progress = "";
  const found = { path: "verified mongod.exe", version: "8.2.0" };
  const actual = await ensureMongo(server, root, {
    platform: "win32",
    arch: "x64",
    exists: () => false,
    find: () => {
      if (++finds === 1) return absent();
      return found;
    },
    progress: (s) => {
      progress = s;
    },
    run: async (file, args) => {
      runs++;
      assert.equal(path.basename(file), "powershell.exe");
      const script = decode(args);
      assert.match(script, /MongoDB.Server --exact --source winget/);
      assert.match(script, /Microsoft.VCRedist.2015\+.x64/);
      assert.match(script, /--no-upgrade/);
      assert.match(script, /ADDLOCAL=ServerNoService SHOULD_INSTALL_COMPASS=0/);
      assert.doesNotMatch(
        script,
        /ignore-security-hash|--force|upgrade --all|ServerService/,
      );
    },
  });
  assert.equal(actual, found);
  assert.equal(runs, 1);
  assert.equal(finds, 2);
  assert.match(progress, /administrator approval/);
});
test("installation failures and missing post-install binary propagate without resetting data", async () => {
  await assert.rejects(
    ensureMongo(server, root, {
      platform: "win32",
      arch: "x64",
      find: absent,
      exists: () => false,
      run: async () => {
        throw new Error("cancelled");
      },
    }),
    /cancelled/,
  );
  await assert.rejects(
    ensureMongo(server, root, {
      platform: "win32",
      arch: "x64",
      find: absent,
      exists: () => false,
      run: async () => "",
    }),
    /missing/,
  );
});
test("unsupported architectures fail before launching a prerequisite installer", async () => {
  await assert.rejects(
    ensureMongo(server, root, {
      platform: "win32",
      arch: "arm64",
      find: absent,
      exists: () => false,
      run: () => assert.fail(),
    }),
    /Windows x64/,
  );
});
test("engine selection preserves release series including legacy settings", () => {
  assertEngineReplacement(
    { mongoVersion: "8.2.0" },
    { version: "8.2.9" },
    true,
  );
  assertEngineReplacement(
    {
      mongod: path.join(root, "MongoDB", "Server", "7.0", "bin", "mongod.exe"),
    },
    { version: "7.0.20" },
    true,
  );
  assertEngineReplacement({}, { version: "8.2.0" }, false);
  for (const version of ["7.0.9", "8.0.4", "8.20.1", "9.0.0"])
    assert.throws(
      () =>
        assertEngineReplacement({ mongoVersion: "8.2.0" }, { version }, true),
      /original MongoDB release series/,
    );
  assert.throws(
    () => assertEngineReplacement({}, { version: "8.2.0" }, true),
    /original MongoDB release series/,
  );
});
test("firewall is restricted to executable, private interface, subnet and application port", async () => {
  let script;
  await configureFirewall(server, root, executable, {
    validate: async () => "192.168.1.20",
    run: async (_file, args) => {
      script = decode(args);
    },
  });
  assert.match(script, /-Verb RunAs -WindowStyle Hidden -Wait/);
  const command = inner(script);
  assert.match(command, /-Profile Private/);
  assert.match(command, /-RemoteAddress LocalSubnet/);
  assert.match(command, /-LocalAddress \$address -LocalPort \$port/);
  assert.match(command, /-Program \$program -EdgeTraversalPolicy Block/);
  assert.match(command, /NetworkCategory -ne 'Private'/);
  assert.match(command, /Get-NetFirewallProfile -Name Private/);
  assert.match(command, /school''s app.exe/);
  assert.match(command, /\$port=5443/);
  assert.doesNotMatch(
    command,
    /27028|Set-NetConnectionProfile|Set-NetFirewallProfile|Invoke-Expression/,
  );
});
test("client, standalone, foreign interfaces and loopback cannot configure LAN firewall", async () => {
  for (const mode of ["client", "standalone"])
    await assert.rejects(
      configureFirewall(
        {
          connection: {
            mode,
            serverUrl: server.connection.serverUrl,
            fingerprint: "AB".repeat(32),
          },
        },
        root,
        executable,
        { run: () => assert.fail() },
      ),
      /only on the Main Server/,
    );
  await assert.rejects(
    configureFirewall(server, root, executable, {
      validate: async () => {
        throw new Error("foreign interface");
      },
      run: () => assert.fail(),
    }),
    /foreign interface/,
  );
  await assert.rejects(
    configureFirewall(server, root, executable, {
      validate: async () => "127.0.0.1",
      run: () => assert.fail(),
    }),
    /LAN interface/,
  );
});
test("firewall rejects unsafe ports, public addresses and malformed paths", () => {
  const valid = { root, executable, address: "192.168.1.20", port: 5443 };
  for (const extra of [
    { port: 27028 },
    { port: 80 },
    { port: 65536 },
    { port: 5443.5 },
    { address: "8.8.8.8" },
    { address: "192.168.1.2';exit" },
    { executable: "relative.exe" },
  ])
    assert.throws(() => firewallScript({ ...valid, ...extra }));
});
test("firewall updates and removal touch only a stable installation group", async () => {
  const valid = { root, executable, address: "192.168.1.20", port: 5443 };
  const first = inner(firewallScript(valid));
  const group = first.match(/\$group='([^']+)'/)[1];
  assert.equal(
    inner(firewallScript({ ...valid, port: 5444 })).match(
      /\$group='([^']+)'/,
    )[1],
    group,
  );
  assert.notEqual(
    inner(firewallScript({ ...valid, root: root + "other" })).match(
      /\$group='([^']+)'/,
    )[1],
    group,
  );
  await removeFirewall(root, executable, {
    run: async (_file, args) => {
      const command = inner(decode(args));
      assert.match(command, /Get-NetFirewallRule -Group \$group/);
      assert.doesNotMatch(
        command,
        /New-NetFirewallRule|Remove-Item|Stop-Service/,
      );
      assert.equal(command.match(/\$group='([^']+)'/)[1], group);
    },
  });
});
test("denied firewall elevation propagates without claiming success", async () => {
  await assert.rejects(
    configureFirewall(server, root, executable, {
      validate: async () => "192.168.1.20",
      run: async () => {
        throw new Error("UAC denied");
      },
    }),
    /UAC denied/,
  );
});
test(
  "PowerShell setup scripts parse on Windows without installing or changing firewall",
  { skip: process.platform !== "win32" },
  () => {
    const outer = firewallScript({
      root,
      executable,
      address: "192.168.1.20",
      port: 5443,
    });
    const scripts = [
      outer,
      inner(outer),
      installScript(),
      inner(
        firewallScript({
          root,
          executable,
          address: "127.0.0.1",
          port: 5443,
          remove: true,
        }),
      ),
    ];
    for (const source of scripts) {
      const parser = `$tokens=$null; $errors=$null; [System.Management.Automation.Language.Parser]::ParseInput([Console]::In.ReadToEnd(),[ref]$tokens,[ref]$errors)|Out-Null; if($errors.Count){$errors|Out-String|Write-Output; exit 1}`;
      const result = spawnSync(
        path.join(
          process.env.SystemRoot,
          "System32/WindowsPowerShell/v1.0/powershell.exe",
        ),
        [
          "-NoProfile",
          "-NonInteractive",
          "-EncodedCommand",
          Buffer.from(parser, "utf16le").toString("base64"),
        ],
        { windowsHide: true, encoding: "utf8", input: source, timeout: 15000 },
      );
      assert.equal(
        result.status,
        0,
        result.error?.message || result.stdout || result.stderr,
      );
    }
  },
);
test("desktop integration packages setup helper and keeps setup IPC local", () => {
  const read = (file) =>
    fs.readFileSync(path.join(__dirname, "..", file), "utf8");
  assert.match(read("build.cjs"), /"setup.cjs"/);
  assert.match(
    read("main.cjs").replace(/\s+/g, " "),
    /event.senderFrame.url !== bootURL \|\| starting \|\| initializing \|\| restarting \|\| setupBusy/,
  );
  assert.match(read("main.cjs"), /settings.mongoVersion = mongo.version/);
  assert.match(read("preload.cjs"), /configureFirewall/);
  assert.match(read("boot.html"), /Set up and connect/);
  assert.match(
    read("electron-builder.config.cjs"),
    /deleteAppDataOnUninstall: false/,
  );
});
test("PowerShell launcher uses argument arrays and encoded commands without shell interpolation", async () => {
  await powershell("Write-Output 'safe'", async (file, args) => {
    assert.equal(path.isAbsolute(file), true);
    assert.equal(decode(args), "Write-Output 'safe'");
    assert(args.includes("-NonInteractive"));
  });
});
