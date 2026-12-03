// Deliberately does not import dotenv/config or the application's .env loader.
// Cleanup never inherits MONGODB_URI, never provisions records and defaults to preview.
import { pathToFileURL } from "node:url";
import path from "node:path";
import { ConfigurationError } from "../services/schoolConfiguration.js";
import { parseArgs } from "node:util";
import { promises as fs } from "node:fs";
import { createInterface } from "node:readline/promises";
import mongoose from "mongoose";
import {
  TestDataCleanup,
  cleanupTarget,
  cleanupManifest,
} from "../services/testDataCleanup.js";

export async function runCleanupCLI(
  args = process.argv.slice(2),
  env = process.env,
) {
  const { values } = parseArgs({
    args,
    allowPositionals: false,
    options: {
      help: { type: "boolean" },
      manifest: { type: "string" },
      owner: { type: "string" },
      backup: { type: "boolean" },
      execute: { type: "boolean" },
      "expected-digest": { type: "string" },
      "backup-file": { type: "string" },
    },
  });
  if (values.help) {
    console.log(
      "Test-data cleanup: --manifest <json> --owner <owner-id> [--backup | --execute --backup-file <archive>] [--expected-digest <preview-digest>]. Default: read-only dry-run. Uses only TEST_DATA_CLEANUP_URI and explicit development/test NODE_ENV; no application .env is loaded. Owner password: TEST_DATA_CLEANUP_OWNER_PASSWORD. Backup passphrase: TEST_DATA_CLEANUP_PASSPHRASE. Execution requires an interactive, exact confirmation and a verified backup. Stop all writers first.",
    );
    return;
  }
  const config = { NODE_ENV: env.NODE_ENV, uri: env.TEST_DATA_CLEANUP_URI };
  cleanupTarget(config);
  if (!values.manifest || !/^[a-f0-9]{24}$/.test(values.owner || ""))
    throw Error("Provide an explicit manifest file and owner account ID.");
  if (values.backup && values.execute)
    throw Error("Backup preparation and execution are separate operations.");
  if ((await fs.stat(values.manifest)).size > 2 * 1024 * 1024)
    throw Error("Cleanup manifest is too large.");
  const spec = cleanupManifest.parse(
    JSON.parse(await fs.readFile(values.manifest, "utf8")),
  );
  const credentials = {
    ownerId: values.owner,
    ownerPassword: env.TEST_DATA_CLEANUP_OWNER_PASSWORD,
  };
  if (!credentials.ownerPassword)
    throw Error(
      "Set TEST_DATA_CLEANUP_OWNER_PASSWORD without putting it in command arguments.",
    );
  if (values.execute && (!process.stdin.isTTY || !process.stdout.isTTY))
    throw Error("Execution requires an interactive local terminal.");
  const username = env.TEST_DATA_CLEANUP_USERNAME,
    secret = env.TEST_DATA_CLEANUP_PASSWORD;
  if (Boolean(username) !== Boolean(secret))
    throw Error(
      "Provide both cleanup database username and password, or neither.",
    );
  const client = new mongoose.mongo.MongoClient(config.uri, {
    serverSelectionTimeoutMS: 5000,
    directConnection: true,
    ...(username
      ? { auth: { username, password: secret }, authSource: "admin" }
      : {}),
  });
  try {
    await client.connect();
    const service = new TestDataCleanup(config, { client }),
      plan = await service.preview(spec, credentials);
    console.log(JSON.stringify({ mode: "dry-run", ...plan }, null, 2));
    if (!values.backup && !values.execute) return;
    const options = {
      ...credentials,
      expectedDigest: values["expected-digest"],
      passphrase: env.TEST_DATA_CLEANUP_PASSPHRASE,
    };
    service.assertPlan(plan, options.expectedDigest);
    if (values.backup) {
      console.log(
        JSON.stringify(
          {
            mode: "encrypted-backup",
            ...(await service.backup(spec, options)),
          },
          null,
          2,
        ),
      );
      return;
    }
    if (!values["backup-file"])
      throw Error("An already verified cleanup backup is required.");
    const terminal = createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    try {
      const stopped = await terminal.question(
        "Stop all application and test writers. Type APPLICATION STOPPED to attest: ",
      );
      if (stopped !== "APPLICATION STOPPED")
        throw Error("Cleanup cancelled; no records were deleted.");
      const confirmation = await terminal.question(
        `To delete ONLY the previewed synthetic records, type exactly:\n${plan.confirmation}\n> `,
      );
      console.log(
        JSON.stringify(
          await service.execute(spec, {
            ...options,
            backupFile: values["backup-file"],
            confirmation,
            applicationStopped: true,
          }),
          null,
          2,
        ),
      );
    } finally {
      terminal.close();
    }
  } finally {
    await client.close();
  }
}
if (
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
) {
  runCleanupCLI().catch((error) => {
    console.error(
      error instanceof ConfigurationError
        ? error.message
        : error.name === "ZodError"
          ? "Cleanup input validation failed. No records were approved for deletion."
          : "Cleanup failed or was cancelled. Inspect local prerequisites and re-run the dry-run; credentials and driver errors are not printed.",
    );
    process.exitCode = 1;
  });
}
