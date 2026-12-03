import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { build, transform } from "esbuild";
import viteConfig from "../../frontend/vite.config.js";
const require = createRequire(import.meta.url);
const brand = require("../../branding/brand.json");
const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));
const sourceFile = (file) => new URL("../../" + file, import.meta.url);
test("product fallback, school identity and linked company attribution render correctly", async () => {
  const result = await build({
    stdin: {
      contents:
        'export {default as Brand} from "./frontend/src/components/Brand.jsx"; export {default as SchoolIdentity} from "./frontend/src/components/SchoolIdentity.jsx"; export {default as PoweredBy} from "./frontend/src/components/PoweredBy.jsx";',
      resolveDir: repositoryRoot,
      loader: "jsx",
    },
    bundle: true,
    platform: "node",
    format: "cjs",
    packages: "external",
    loader: { ".svg": "dataurl" },
    define: { "import.meta.env": "{}" },
    write: false,
    jsx: "automatic",
  });
  const module = { exports: {} };
  new Function("require", "module", "exports", result.outputFiles[0].text)(
    require,
    module,
    module.exports,
  );
  const { Brand, SchoolIdentity, PoweredBy } = module.exports;
  const fallback = renderToStaticMarkup(React.createElement(Brand));
  assert.ok(fallback.includes(brand.productName));
  assert.ok(fallback.includes(brand.companyName));
  assert.match(fallback, /data:image\/svg\+xml/);
  const school = {
    name: "Neighbourhood Academy",
    logoUrl: "/api/branding/schools/123/logo",
    city: "Lagos",
    phone: "School private phone",
  };
  const schoolHtml = renderToStaticMarkup(
    React.createElement(Brand, { school }),
  );
  assert.ok(schoolHtml.includes(school.name));
  assert.ok(schoolHtml.includes(school.logoUrl));
  assert.ok(schoolHtml.includes(school.phone));
  assert.ok(!schoolHtml.includes(brand.productName));
  assert.ok(
    renderToStaticMarkup(
      React.createElement(SchoolIdentity, { school }),
    ).includes(school.name),
  );
  const footer = renderToStaticMarkup(React.createElement(PoweredBy));
  assert.ok(footer.includes("Powered by Bigi Technologies"));
  assert.ok(footer.includes('href="https://wa.me/2348168026276"'));
  assert.ok(footer.includes('rel="noopener noreferrer"'));
});
test("browser HTML uses centralized title, theme and cap favicon with no default Electron or old product branding", async () => {
  const input = await fs.readFile(sourceFile("frontend/index.html"), "utf8");
  const plugin = viteConfig.plugins.find((p) => p.name === "product-branding"),
    html = plugin.transformIndexHtml(input);
  assert.ok(html.includes(`<title>${brand.productName}</title>`));
  assert.ok(html.includes(`content="${brand.navy}"`));
  assert.match(html, /rel="icon"[^>]*href="data:image\/svg\+xml/);
  assert.ok(!html.includes("__BRAND_"));
  assert.ok(!html.includes("School Management"));
  for (const file of [
    "frontend/src/components/Layout.jsx",
    "frontend/src/pages/Login.jsx",
    "frontend/src/pages/StudentLogin.jsx",
    "frontend/src/components/DesktopSetup.jsx",
  ]) {
    const source = await fs.readFile(sourceFile(file), "utf8");
    assert.ok(!source.includes("Developed by Dev_Bigi"));
    assert.ok(source.includes("<PoweredBy"));
    await transform(source, { loader: "jsx" });
  }
  await transform(await fs.readFile(sourceFile("frontend/src/main.jsx"), "utf8"), {
    loader: "jsx",
  });
});
