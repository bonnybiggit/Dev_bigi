const {
  readCustomerConfig,
  verifierEnvironment,
} = require("./customer-config.cjs");
// Forward only OS and explicitly supported school pairing settings. Customer
// licensing is pinned to public release configuration, never the build host.
const runtimeKeys = [
  "SystemRoot",
  "WINDIR",
  "PATH",
  "PATHEXT",
  "COMSPEC",
  "TEMP",
  "TMP",
  "USERPROFILE",
  "LOCALAPPDATA",
  "APPDATA",
  "ProgramFiles",
  "ProgramFiles(x86)",
  "NUMBER_OF_PROCESSORS",
  "CLOUD_SYNC_MODE",
  "CLOUD_SYNC_URL",
  "CLOUD_SYNC_PEERS",
  "OWNER_MESSAGE_PEERS",
  "CLOUD_BACKUP_MODE",
  "CLOUD_BACKUP_URL",
  "CLOUD_BACKUP_PEERS",
];
function childEnvironment(env = process.env, config = readCustomerConfig()) {
  return {
    ...Object.fromEntries(
      runtimeKeys.filter((key) => env[key]).map((key) => [key, env[key]]),
    ),
    ...verifierEnvironment(config),
  };
}
module.exports = { childEnvironment };
