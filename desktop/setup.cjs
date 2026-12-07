const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { createHash } = require("node:crypto");
const { isIP } = require("node:net");
const { findMongod } = require("./mongo.cjs");
const { connectionInput, validateAddress } = require("./network.cjs");

const psQuote = (value) => "'" + String(value).replaceAll("'", "''") + "'";
const encode = (script) => Buffer.from(script, "utf16le").toString("base64");
function run(file, args, timeout = 600000) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      windowsHide: true,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(
        new Error(
          "Windows setup timed out. An elevated operation may still be finishing; wait before retrying.",
        ),
      );
    }, timeout);
    child.stdout.on("data", (data) => {
      output = (output + data).slice(-4000);
    });
    child.stderr.on("data", (data) => {
      output = (output + data).slice(-4000);
    });
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      code === 0
        ? resolve(output.trim())
        : reject(
            new Error(`Windows setup failed (${code}). ${output.slice(-1200)}`),
          );
    });
  });
}
function powershell(script, execute = run) {
  const file = path.join(
    process.env.SystemRoot || "C:\\Windows",
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
  return execute(file, [
    "-NoProfile",
    "-NonInteractive",
    "-WindowStyle",
    "Hidden",
    "-EncodedCommand",
    encode(script),
  ]);
}
function installScript() {
  // WinGet verifies the selected source manifest's installer hash. Restrict MSI
  // features to binaries: never create a second database service or Compass.
  return `$ErrorActionPreference='Stop'
$w=Get-Command winget.exe -ErrorAction Stop
# WinGet: success, no applicable upgrade, or package already installed.
$allowedExitCodes=@(0,-1978335189,-1978335135)
& $w.Source install --id Microsoft.VCRedist.2015+.x64 --exact --source winget --architecture x64 --silent --no-upgrade --disable-interactivity --accept-source-agreements --accept-package-agreements
if($LASTEXITCODE -notin $allowedExitCodes){throw 'Visual C++ prerequisite setup failed; no school data was changed.'}
& $w.Source install --id MongoDB.Server --exact --source winget --architecture x64 --silent --no-upgrade --disable-interactivity --accept-source-agreements --accept-package-agreements --override '/qn /norestart ADDLOCAL=ServerNoService SHOULD_INSTALL_COMPASS=0'
if($LASTEXITCODE -notin $allowedExitCodes){throw 'MongoDB prerequisite installation failed. Check WinGet, internet access and Windows elevation; existing data was retained.'}`;
}
async function ensureMongo(settings, root, dependencies = {}) {
  const find = dependencies.find || findMongod;
  const exists = dependencies.exists || fs.existsSync;
  if (settings.connection.mode === "client") return null;
  try {
    return find(settings.mongod);
  } catch (error) {
    if (settings.mongod || exists(path.join(root, "mongodb", "data")))
      throw new Error(
        "The existing MongoDB engine is unavailable. Restore its original mongod.exe using Choose MongoDB; automatic engine replacement is disabled to preserve upgrades and data.",
        { cause: error },
      );
  }
  if (
    (dependencies.platform || process.platform) !== "win32" ||
    (dependencies.arch || process.arch) !== "x64"
  )
    throw new Error("Automatic MongoDB setup requires Windows x64.");
  dependencies.progress?.(
    "Setting up the components BigiSchool needs. Please stay connected to the internet; Windows administrator approval may be required...",
  );
  await powershell(installScript(), dependencies.run);
  return find();
}
function firewallScript({ root, executable, address, port, remove = false }) {
  if (
    !path.isAbsolute(root) ||
    !path.isAbsolute(executable) ||
    isIP(address) !== 4 ||
    !Number.isInteger(port) ||
    port < 1024 ||
    port > 65535 ||
    port === 27028
  )
    throw new Error("Invalid local firewall configuration.");
  if (!remove)
    connectionInput({
      mode: "server",
      serverUrl: `https://${address}:${port}`,
    });
  const group =
    "SchoolDesktop-" +
    createHash("sha256")
      .update(path.resolve(root).toLowerCase())
      .digest("hex")
      .slice(0, 20);
  const values = `$group=${psQuote(group)}; $program=${psQuote(executable)}; $address=${psQuote(address)}; $port=${port}`;
  const operation = remove
    ? `Get-NetFirewallRule -Group $group -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction Stop`
    : `
$nic=Get-NetIPAddress -AddressFamily IPv4 -IPAddress $address -ErrorAction Stop
$profile=Get-NetConnectionProfile -InterfaceIndex $nic.InterfaceIndex -ErrorAction Stop
if($profile.NetworkCategory -ne 'Private'){throw 'Set the intended trusted LAN to Private in Windows Settings, then retry. Public networks are never enabled automatically.'}
if(!(Get-NetFirewallProfile -Name Private -ErrorAction Stop).Enabled){throw 'Enable the Windows Private firewall before configuring LAN access.'}
if(!(Test-Path -LiteralPath $program -PathType Leaf)){throw 'Application executable is missing.'}
Get-NetFirewallRule -Group $group -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction Stop
New-NetFirewallRule -Name ($group+'-HTTPS') -DisplayName 'School Main Server HTTPS (local subnet)' -Group $group -Direction Inbound -Action Allow -Enabled True -Profile Private -Protocol TCP -LocalAddress $address -LocalPort $port -RemoteAddress LocalSubnet -Program $program -EdgeTraversalPolicy Block -ErrorAction Stop | Out-Null`;
  const inner = encode(
    `$ErrorActionPreference='Stop'; try { ${values}; ${operation}; exit 0 } catch { exit 1 }`,
  );
  // Elevate an immutable encoded command, never a script in a writable temp file.
  return `$ErrorActionPreference='Stop'; try { $p=Start-Process -FilePath "$PSHOME\\powershell.exe" -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList '-NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand ${inner}'; if($p.ExitCode -ne 0){throw 'Firewall setup was denied or failed. Verify the LAN is Private and Windows Firewall is enabled, then retry.'} } catch { Write-Error $_; exit 1 }`;
}
async function configureFirewall(
  settings,
  root,
  executable,
  dependencies = {},
) {
  const connection = connectionInput(settings.connection);
  if (connection.mode !== "server")
    throw new Error("Firewall setup is available only on the Main Server.");
  const address = await (dependencies.validate || validateAddress)(connection);
  if (address.startsWith("127."))
    throw new Error("Choose a LAN interface rather than loopback.");
  await powershell(
    firewallScript({
      root,
      executable,
      address,
      port: Number(new URL(connection.serverUrl).port),
    }),
    dependencies.run,
  );
  return "Private LAN HTTPS firewall rule configured. Public networks and MongoDB remain closed by this setup.";
}
async function removeFirewall(root, executable, dependencies = {}) {
  await powershell(
    firewallScript({
      root,
      executable,
      address: "127.0.0.1",
      port: 5443,
      remove: true,
    }),
    dependencies.run,
  );
  return "This installation's LAN firewall rules removed. School data and other firewall rules were retained.";
}
function assertEngineReplacement(settings, found, hasData) {
  if (!hasData) return;
  let previous = settings.mongoVersion;
  if (!previous && settings.mongod) {
    try {
      previous = findMongod(settings.mongod).version;
    } catch {
      /* recover series from the original standard install path */
    }
  }
  const series =
    previous?.split(".").slice(0, 2).join(".") ||
    settings.mongod?.match(/[\\/]Server[\\/](\d+\.\d+)[\\/]/i)?.[1];
  if (!series || !found.version.startsWith(series + "."))
    throw new Error(
      "Existing data requires its original MongoDB release series. Engine upgrades require a separately planned backup and migration.",
    );
}
module.exports = {
  ensureMongo,
  configureFirewall,
  removeFirewall,
  assertEngineReplacement,
  firewallScript,
  installScript,
  powershell,
};
