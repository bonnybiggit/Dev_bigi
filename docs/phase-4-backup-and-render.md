# Phase 4 backup operations and Render configuration

No deployment, installer build, live-data restoration or cloud account changes are performed by this change.

## Local school backups

The designated active school backup owner re-enters their password and archive passphrase for inspection. Inspection validates encryption, checksums, school/owner identity, inventory and relationships before returning archived school details, archive date, encrypted size, total records and counts. Read-only previews show at most five rows per supported collection; accounts, password hashes, medical information, attachments and arbitrary snapshots are excluded. Imported archive metadata becomes verified only after these checks. Previews are not stored in backup history.

Daily school schedules are configured on the local Main Server desktop, separately for each school. Times use Africa/Lagos. The server must be running; a due backup catches up after startup. The passphrase is protected with the existing Windows CurrentUser DPAPI implementation and is never returned by the schedule API. Keep an independent copy. School ownership is checked again on every run; revoked ownership disables the schedule. Disabling removes the protected secret. Restoring a school disables its schedule until the owner reconfigures it. No backup is deleted automatically.

Cloud scheduling requires an individually paired school, verified recovery email and registered recovery key. Use that key as the scheduled archive passphrase. A local encrypted archive is created first. If cloud transfer fails, it is retained and retried every five minutes using the same archive ID; an internet outage does not block the local backup. Archive uploads currently have a 64 MiB limit and the vault retains up to 100 archive identities per school, including incomplete uploads. Review capacity before enabling schedules.

## Render vault service

Use a **separate Node web service and dedicated durable MongoDB replica-set database**. Do not point the vault at a school's localhost database or reuse the license issuer/portal receiver database. The vault stores encrypted archive chunks and authorization metadata in MongoDB with majority, journaled writes. It does not use `CLOUD_BACKUP_DIRECTORY` or Render's local filesystem for archive retention. No Render persistent disk is required for this storage design; database storage and backup capacity must be provisioned separately. Render's default filesystem is ephemeral. See [Render deployment storage](https://render.com/docs/deploys) and [MongoDB write concern](https://www.mongodb.com/docs/manual/core/replica-set-write-concern/).

Prepare these settings; publishing remains a separate authorized step:

| Setting | Value |
| --- | --- |
| Repository root | Root of this repository |
| Runtime | Node supporting this repository's ES modules/JSON import attributes (Node 24) |
| Build command | `npm ci` |
| Start command | `npm start -w backend` |
| Health check | `/api/health` |
| `NODE_ENV` | `production` |
| `MONGODB_URI` | Dedicated durable vault database URI, TLS enabled, `retryWrites=true&w=majority&journal=true&wtimeoutMS=10000` |
| `JWT_SECRET` | Independent random secret, at least 32 characters |
| `FRONTEND_ORIGIN` | Vault's exact public HTTPS origin, with no path |
| `CLOUD_BACKUP_MODE` | `vault` |
| `CLOUD_BACKUP_PEERS` | Per-school pairing JSON below |
| `CLOUD_BACKUP_MAIL_URL` | `https://YOUR-EMAIL-ADAPTER/api/email/send` |
| `CLOUD_BACKUP_MAIL_TOKEN` | At least 32 random characters; matches adapter `EMAIL_ADAPTER_TOKEN` |
| `BACKUPS_ENABLED` | `false` |
| `TENANT_BACKUPS_ENABLED` | `false` (vault never restores local school records) |
| `CLOUD_SYNC_MODE` | `off` |
| `LICENSE_MODE` | `off`; no license signing key or owner credentials |
| `SELF_REGISTRATION_ENABLED` | `false` |
| `EMAIL_NOTIFICATIONS_ENABLED` | `false` (recovery mail uses the authenticated adapter directly) |
| `PORT` | Let Render supply it |

Use a service plan appropriate for predictable availability. Free Render services can spin down after inactivity, which can delay email recovery and cause transfer timeouts: [Render FAQ](https://render.com/docs/faq). Restrict MongoDB access to the vault service's network/egress and a least-privilege database account; enable independent database backups/monitoring. Do not expose the school MongoDB port: its bind address remains `127.0.0.1`.

## Individual school pairing

Each source and vault must have the same pairing entry for that school. Use real values privately; do not commit secrets:

```json
[{"schoolId":"24-character-school-object-id","schoolCode":"SCH-permanent-uuid","sourceId":"unique-source-uuid","key":"unique-32-random-bytes-in-base64"}]
```

`schoolId` is the existing MongoDB school ID; `schoolCode` is its permanent SCH code. Generate a UUID for `sourceId` and a unique 32-byte random key for each school. Existing validation rejects reused school IDs, codes or pairing keys. Pairing keys authenticate signed machine requests; they are different from the recovery key and the vault mail token. Keep them only in backend/Main Server configuration. Never put them in frontend variables, QR codes, installer release configuration or shared diagnostics.

On each Main Server configure `CLOUD_BACKUP_MODE=source`, `CLOUD_BACKUP_URL=https://YOUR-VAULT`, and only its own `CLOUD_BACKUP_PEERS` entries. These existing environment settings are forwarded to the desktop worker. School data and MongoDB remain local. In School Backup & Recovery, the designated owner verifies their recovery email, generates/registers a recovery key, saves it outside the PC, and makes a verified cloud upload. The vault cannot decrypt that archive: it stores only the recovery proof/key ID and ciphertext, not the archive passphrase or raw recovery key.

The existing email adapter is a separate web service: root build `npm ci`, start `npm run start:email-adapter -w backend`, health `/health`; configure its dedicated `MONGODB_URI`, matching `EMAIL_ADAPTER_TOKEN`, `RESEND_API_KEY` and verified-domain `EMAIL_FROM`. Do not send a real recovery email as a configuration test without authorization. Database/network availability and email delivery must be verified by the operator after a separately authorized deployment.

## Recovery and isolated validation

On an empty replacement Main Server, create or resume the temporary local recovery account. Its dedicated session grants only recovery endpoints, never owner console or installed-school administration, and stops working once a school exists. Cloud recovery requires the permanent school code, saved recovery key, an email code sent to the previously verified address, and the archived school owner's password before staging/activation. Codes expire after ten minutes and are single-use. Grants expire and are invalidated by email/key changes. Revoking a recovery key deliberately removes recovery access to archives encrypted with it; retain older keys and local copies according to school policy.

Always inspect first, stage into an inactive database, then activate only after reviewing the exact school and confirmation. Existing same-installation activation creates an encrypted pre-restore copy, restores only that school's IDs/counters and revokes its sessions. Other schools and platform data remain isolated. A passphrase, key or email code alone is insufficient to bypass the remaining checks.

Focused tests use MongoMemoryReplSet and temporary archives, never a configured production URI. Restoration checks operate only on synthetic fixture schools and inactive/replacement test databases. Do not run any restoration drill against retained school records.
