const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
async function installationId(root) {
  const file = path.join(root, "license-installation.json");
  try {
    await fs.writeFile(file, JSON.stringify({ installationId: randomUUID() }), {
      flag: "wx",
      mode: 0o600,
    });
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
  const value = JSON.parse(await fs.readFile(file, "utf8")).installationId;
  if (
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
      value || "",
    )
  )
    throw new Error(
      "Invalid licensing installation identity. Restore the saved identity; do not silently replace it.",
    );
  return value;
}
module.exports = { installationId };
