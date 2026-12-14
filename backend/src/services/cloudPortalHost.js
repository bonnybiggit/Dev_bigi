import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { desktopGateway } from "./desktopGateway.js";

// Reuse the hardened static gateway so cookies, API and portal share one origin.
export function cloudPortalHandler(
  config,
  api,
  frontend = fileURLToPath(new URL("../../../frontend/dist/", import.meta.url)),
) {
  if (!config.CLOUD_PORTAL_STATIC) return api;
  if (
    config.CLOUD_SYNC_MODE !== "receiver" ||
    !existsSync(path.join(frontend, "index.html"))
  )
    throw new Error(
      "Cloud portal hosting requires a receiver and prepared frontend assets.",
    );
  return desktopGateway({
    origin: config.FRONTEND_ORIGIN,
    frontend,
    api,
    lan: true,
    connection: { mode: "remote", serverUrl: null },
  });
}
