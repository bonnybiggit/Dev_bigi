import QRCode from "qrcode";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { connectionInput } = require("../../../desktop/network.cjs");

// Public connection information only. Never forward runtime settings, paths,
// desktop tokens, private keys, database credentials or school/account details.
export async function lanConnection({
  serverUrl,
  fingerprint,
  rootFingerprint,
  expiresAt,
}) {
  const connection = connectionInput({
    mode: "client",
    serverUrl,
    fingerprint,
  });
  if (!/^[A-F0-9]{64}$/.test(rootFingerprint || ""))
    throw Error("Invalid LAN root fingerprint.");
  const portalUrl = connection.serverUrl + "/portals";
  return {
    mode: "server",
    serverUrl: connection.serverUrl,
    portalUrl,
    fingerprint: connection.fingerprint,
    rootFingerprint,
    expiresAt,
    qrDataUrl: await QRCode.toDataURL(portalUrl, {
      errorCorrectionLevel: "M",
      margin: 4,
      width: 256,
    }),
  };
}
