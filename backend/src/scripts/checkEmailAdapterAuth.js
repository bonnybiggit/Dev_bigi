// Authentication-only probe. Invalid JSON cannot reach the adapter, database or
// Resend. Credentials stay in memory and are never included in output/errors.
import https from "node:https";
import { promises as fs } from "node:fs";
import dns from "node:dns";

const endpoint = new URL(
  process.env.EMAIL_ADAPTER_URL ||
    "https://bigischool-email.onrender.com/api/email/send",
);
if (
  endpoint.protocol !== "https:" ||
  endpoint.username ||
  endpoint.password ||
  endpoint.search ||
  endpoint.hash ||
  endpoint.pathname !== "/api/email/send"
)
  throw Error(
    "Use the adapter's HTTPS /api/email/send URL without credentials or query parameters.",
  );
if (process.argv.includes("--public-dns"))
  dns.setServers(["1.1.1.1", "8.8.8.8"]);
const fileArgument = process.argv.indexOf("--token-file");
const token =
  fileArgument >= 0
    ? (await fs.readFile(process.argv[fileArgument + 1], "utf8")).trim()
    : process.env.EMAIL_ADAPTER_TOKEN;
const controlOnly = process.argv.includes("--unauthenticated-only");
if (
  !controlOnly &&
  (!token || token.length < 32 || token.length > 512 || /[\r\n]/.test(token))
)
  throw Error(
    "Authenticated check requires the existing EMAIL_ADAPTER_TOKEN in the process environment or a token-only file. Do not paste credentials into commands or chat.",
  );

async function probe(authenticated) {
  return new Promise((resolve) => {
    const body = "{invalid";
    const req = https.request(
      endpoint,
      {
        method: "POST",
        agent: false,
        lookup(host, options, callback) {
          dns.promises.resolve4(host).then(
            (addresses) =>
              callback(
                null,
                ...(options.all
                  ? [addresses.map((address) => ({ address, family: 4 }))]
                  : [addresses[0], 4]),
              ),
            () => callback(Error("DNS unavailable")),
          );
        },
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
          ...(authenticated ? { Authorization: "Bearer " + token } : {}),
        },
      },
      (response) => {
        let body = "";
        response.on("data", (chunk) => {
          body += chunk;
          if (body.length > 4096) req.destroy();
        });
        response.on("error", () =>
          resolve({ authenticated, unavailable: true }),
        );
        response.on("end", () => {
          let invalidJsonRejected = false;
          try {
            invalidJsonRejected =
              JSON.parse(body).message === "Invalid email request.";
          } catch {
            /* Do not print provider/service bodies. */
          }
          resolve({
            authenticated,
            httpStatus: response.statusCode,
            passed: authenticated
              ? response.statusCode === 400 && invalidJsonRejected
              : response.statusCode === 401,
          });
        });
      },
    );
    const timer = setTimeout(() => req.destroy(), 30000);
    req.once("close", () => clearTimeout(timer));
    req.once("error", () => resolve({ authenticated, unavailable: true }));
    req.end(body);
  });
}
const results = [await probe(false)];
if (!controlOnly) results.push(await probe(true));
console.log(
  JSON.stringify(
    {
      authenticationOnly: true,
      validEmailSubmitted: false,
      results,
      positiveAuthenticationVerified: results.some(
        (result) => result.authenticated && result.passed,
      ),
    },
    null,
    2,
  ),
);
if (results.some((result) => !result.passed)) process.exitCode = 1;
