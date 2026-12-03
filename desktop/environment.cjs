// Forward only settings understood by the bundled runtime, never an arbitrary host environment.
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
  "CLOUD_BACKUP_MODE",
  "CLOUD_BACKUP_URL",
  "CLOUD_BACKUP_PEERS",
  "LICENSE_MODE",
  "LICENSE_PUBLIC_KEY",
  "LICENSE_INSTALLATION_ID",
  "LICENSE_PRIVATE_KEY",
  "LICENSE_OWNER_ID",
  "LICENSE_ACTIVATION_URL",
];
const issuerKeys = [
  "SELF_REGISTRATION_ENABLED",
  "SELF_REGISTRATION_PACKAGE_ID",
  "EMAIL_NOTIFICATIONS_ENABLED",
  "EMAIL_ADAPTER_URL",
  "EMAIL_ADAPTER_TOKEN",
  "REGISTRATION_OTP_SECRET",
];
function childEnvironment(env = process.env) {
  const keys =
    env.LICENSE_MODE === "issuer"
      ? [...runtimeKeys, ...issuerKeys]
      : runtimeKeys;
  return Object.fromEntries(
    keys.filter((key) => env[key]).map((key) => [key, env[key]]),
  );
}
module.exports = { childEnvironment };
