const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const { brand, openCompanyContact } = require("../branding.cjs");
const config = require("../electron-builder.config.cjs");
const root = path.resolve(__dirname, "../..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("desktop branding changes display identity while retaining the installed application's upgrade and data identities", () => {
  require("app-builder-lib/out/util/config/config").validateConfiguration(
    config,
    require("builder-util").debug,
  );
  assert.equal(config.productName, "BigiSchool");
  assert.equal(config.extraMetadata.author.name, "Bigi Technologies");
  assert.equal(config.nsis.shortcutName, brand.productName);
  assert.equal(config.appId, "org.schoolmanagement.desktop.preview");
  assert.equal(config.executableName, "BigiSchool");
  assert.equal(config.artifactName, "BigiSchool.exe");
  assert.equal(config.nsis.uninstallDisplayName, "BigiSchool");
  assert.equal(config.win.signtoolOptions.publisherName, "Bigi Technologies");
  assert.equal(
    brand.compatibility.legacyExecutableName,
    "School Management Desktop Preview",
  );
  assert.equal(
    brand.compatibility.dataDirectory,
    "SchoolManagementDesktopPreview",
  );
  assert.equal(
    require("../package.json").name,
    brand.compatibility.packageName,
  );
  assert.equal(config.nsis.deleteAppDataOnUninstall, false);
  assert.equal(config.win.signAndEditExecutable, true);
  assert.equal(config.win.icon, config.nsis.installerIcon);
  assert.equal(config.win.icon, config.nsis.uninstallerIcon);
  assert.ok(config.files.includes("branding/**/*"));
  assert.match(
    read("desktop/build.cjs"),
    /fs\.cpSync\([\s\S]*?path\.join\(root, "branding"\)/,
  );
  assert.match(read("desktop/main.cjs"), /app\.setPath\("userData", root\)/);
  assert.match(read("desktop/main.cjs"), /brand\.compatibility\.dataDirectory/);
  assert.match(
    read("desktop/installer/preserve-data.nsh"),
    /\$LOCALAPPDATA\\SchoolManagementDesktopPreview/,
  );
  const { AppInfo } = require("app-builder-lib/out/appInfo");
  const metadata = { ...require("../package.json"), ...config.extraMetadata };
  const app = new AppInfo({ config, metadata });
  const legacy = new AppInfo({
    config: {
      ...config,
      productName: brand.compatibility.legacyExecutableName,
      executableName: brand.compatibility.legacyExecutableName,
    },
    metadata,
  });
  assert.equal(app.companyName, brand.companyName);
  assert.equal(app.productFilename, "BigiSchool");
  assert.equal(
    app.id,
    legacy.id,
    "NSIS derives its upgrade GUID from this unchanged app ID",
  );
  assert.ok(
    !/desktop preview/i.test(
      [
        app.productName,
        app.productFilename,
        app.companyName,
        config.nsis.shortcutName,
        config.nsis.uninstallDisplayName,
        config.artifactName,
      ].join(" "),
    ),
  );
  assert.match(
    read("desktop/build.cjs"),
    /const installerFilename = `\$\{brand.productName\}\.exe`/,
  );
  assert.ok(
    !read("desktop/main.cjs").includes('"Desktop preview startup failed"'),
  );
});

test("verification helpers retain legacy fixtures and select BigiSchool after an executable upgrade", () => {
  const os = require("node:os");
  const { installedExecutable, releaseInstaller } = require("../branding.cjs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bigi-brand-paths-"));
  try {
    const old = path.join(
      dir,
      `${brand.compatibility.legacyExecutableName}.exe`,
    );
    fs.writeFileSync(old, "synthetic legacy marker");
    assert.equal(installedExecutable(dir), old);
    const current = path.join(dir, `${brand.productName}.exe`);
    fs.writeFileSync(current, "synthetic current marker");
    assert.equal(installedExecutable(dir), current);
    fs.mkdirSync(path.join(dir, "release"));
    fs.writeFileSync(path.join(dir, "release", "setup.exe"), "legacy marker");
    assert.equal(releaseInstaller(dir), path.join(dir, "release", "setup.exe"));
    fs.writeFileSync(
      path.join(dir, "release", "BigiSchool.exe"),
      "current marker",
    );
    assert.equal(
      releaseInstaller(dir),
      path.join(dir, "release", "BigiSchool.exe"),
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
test("company link opens only the configured HTTPS contact; arbitrary external and executable URLs remain blocked", async () => {
  const opened = [],
    shell = { openExternal: async (url) => opened.push(url) };
  assert.equal(openCompanyContact("https://wa.me/2348168026276", shell), true);
  for (const url of [
    "https://example.com",
    "file:///C:/Windows/notepad.exe",
    "javascript:alert(1)",
    brand.contactUrl + "?text=unexpected",
    brand.contactUrl + "#fragment",
    "http://wa.me/2348168026276",
    "https://wa.me@attacker.example/2348168026276",
  ])
    assert.equal(openCompanyContact(url, shell), false);
  assert.deepEqual(opened, [brand.contactUrl]);
  assert.equal(
    openCompanyContact(brand.contactUrl, {
      openExternal: async () => {
        throw new Error("no browser");
      },
    }),
    true,
  );
  await new Promise((resolve) => setImmediate(resolve));
  const main = read("desktop/main.cjs");
  assert.match(main, /if \(trustedPage\(\)\) openCompanyContact\(url, shell\)/);
  assert.match(main, /return \{ action: "deny" \}/);
  assert.match(main, /nodeIntegration: false/);
  assert.match(main, /contextIsolation: true/);
  assert.match(main, /url === iconFileUrl/);
  assert.match(
    require("../branding.cjs").iconFileUrl,
    /\/branding\/icon\.svg$/,
  );
});
function inspectPng(buffer) {
  assert.deepEqual(
    [...buffer.subarray(0, 8)],
    [137, 80, 78, 71, 13, 10, 26, 10],
  );
  const width = buffer.readUInt32BE(16),
    height = buffer.readUInt32BE(20),
    chunks = [];
  for (let offset = 8; offset < buffer.length;) {
    const length = buffer.readUInt32BE(offset),
      name = buffer.toString("ascii", offset + 4, offset + 8);
    if (name === "IDAT")
      chunks.push(buffer.subarray(offset + 8, offset + 8 + length));
    offset += length + 12;
  }
  const pixels = zlib.inflateSync(Buffer.concat(chunks));
  assert.equal(pixels.length, (width * 4 + 1) * height);
  return { width, height, pixels };
}
test("graduation-cap SVG, PNG and six-resolution Windows ICO are valid with navy and gold pixels", () => {
  const svg = read("branding/icon.svg");
  assert.ok(svg.includes(brand.navy));
  assert.ok(svg.includes(brand.gold));
  const png = inspectPng(fs.readFileSync(path.join(root, "branding/icon.png")));
  assert.equal(png.width, 256);
  assert.equal(png.height, 256);
  for (const color of [brand.navy, brand.gold]) {
    const rgba = Buffer.from([
      ...color
        .slice(1)
        .match(/../g)
        .map((hex) => parseInt(hex, 16)),
      255,
    ]);
    assert.ok(png.pixels.includes(rgba));
  }
  const ico = fs.readFileSync(config.win.icon);
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt16LE(4), 6);
  for (let n = 0; n < 6; n++) {
    const entry = 6 + n * 16,
      size = ico[entry] || 256,
      length = ico.readUInt32LE(entry + 8),
      offset = ico.readUInt32LE(entry + 12);
    const image = inspectPng(ico.subarray(offset, offset + length));
    assert.equal(image.width, size);
    assert.equal(image.height, size);
  }
});
