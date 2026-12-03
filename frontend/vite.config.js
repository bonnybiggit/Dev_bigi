import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import fs from "node:fs";
import brand from "../branding/brand.json" with { type: "json" };
const mark = fs.readFileSync(
  new URL("../branding/icon.svg", import.meta.url),
  "utf8",
);
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: "product-branding",
      transformIndexHtml: (html) =>
        html
          .replaceAll(
            "__PRODUCT_NAME__",
            brand.productName.replaceAll("&", "&amp;").replaceAll("<", "&lt;"),
          )
          .replaceAll("__BRAND_NAVY__", brand.navy)
          .replaceAll(
            "__BRAND_ICON__",
            `data:image/svg+xml,${encodeURIComponent(mark).replaceAll("'", "%27")}`,
          ),
    },
  ],
  server: { proxy: { "/api": "http://localhost:5000" } },
});
