# Phase 5: remote student and parent access

Implementation prepared locally; no build, push, deployment, production pairing or live-record restoration was performed.

## Behavior and boundaries

The existing cloud projection, authenticated AES-256-GCM envelopes, durable Mongo outbox, per-school leases, transactions and replay acknowledgements remain the synchronization protocol. The Main Server captures approximately every minute while enabled and checks for work every 15 seconds. Failures retain the exact encrypted pending packet and retry with backoff up to five minutes. After reconnection, an already accepted old packet is acknowledged before an immediate fresh snapshot; an expired unaccepted packet is recaptured at the same sequence. Intermediate local changes are included in the next snapshot. This is a latest-state replica, not an audit log or backup.

Pairing is opt-in by the designated school backup owner, with their current password. An inactive owner or changed owner stops synchronization. Each peer has a separate school ID, permanent school code, source UUID and random 32-byte base64 key. Never share keys between schools, reset revision counters to resolve a conflict, or enable an unreviewed replacement source. Upgrade source and receiver together before enabling the new projection fields. Existing pending packets remain replayable.

The remote receiver allows student and parent authentication and authorized portal reads only. Staff/admin logins, submissions, password/passport changes, machine administration and backup/license activation operations are denied on the server. Existing guardian links, account status, sessions, publication rules and per-child fee clearance remain authoritative. Remote portal selection shows only student and parent choices. Changes must be made on the school LAN.

Authenticated accounts can read only their own school's sync metadata, including when its data has expired. Data requests still require a paired snapshot captured within five minutes. The banner warns after two minutes; a monotonic browser timer prevents a wrong phone clock extending freshness. An expired, missing or unreachable copy hides portal records, checks again every 15 seconds, and reconnects on focus/network return or manual retry. Read access resumes with fresh requests after recovery. A school offline for more than five minutes remains usable locally; remote records are intentionally unavailable until synchronization returns.

Only a validated portal projection leaves the LAN. Administrator credentials, local backup material, license tokens and signing/installation secrets are excluded. The source's minimal license status is synchronized for display; remote access stays read-only regardless of license state. Existing source licensing, backup schedules and cloud backup pairing remain unchanged. The encrypted packet is decrypted into a dedicated receiver database for authorized queries: use managed database encryption at rest, TLS and a least-privileged service account. This replica is not a replacement for encrypted backups.

## Render web service (future configuration only)

Use a **separate always-on Node web service** and a **dedicated initially empty durable MongoDB replica-set database**, such as Atlas. Never point the receiver at a school's local database, backup vault database or licensing issuer database. Mongo transactions and majority+journalled writes are required. Render's filesystem is ephemeral; receiver records and synchronization metadata live in the managed database, not a Render disk. Paid services avoid free-plan spin-down. See [Render service settings](https://render.com/docs/web-services), [free-service limits](https://render.com/docs/free), and [health checks](https://render.com/docs/health-checks).

Use repository root, Node 24, future build command `npm ci --include=dev && npm run build -w frontend`, start command `npm start -w backend`. These commands are deployment instructions only and were not run for this phase. Leave `VITE_API_URL` unset so `/api` uses the same origin. `CLOUD_PORTAL_STATIC=true` reuses the existing hardened static gateway for built assets, SPA routes, origin checks and secret-file blocking. Missing frontend assets fail startup. Keep automatic deployment off until approved.

| Setting | Receiver value |
| --- | --- |
| `NODE_ENV` | `production` |
| `NODE_VERSION` | `24` |
| `PORT` | Render-provided listening port |
| `FRONTEND_ORIGIN` | Exact public HTTPS service origin, without trailing slash, e.g. `https://school-portals.onrender.com` |
| `MONGODB_URI` | Dedicated remote replica-set database, TLS enabled, majority writes; store as a secret |
| `JWT_SECRET` | Independent random secret, at least 32 characters; never reuse the local installation's secret |
| `CLOUD_SYNC_MODE` | `receiver` |
| `CLOUD_PORTAL_STATIC` | `true` |
| `CLOUD_SYNC_PEERS` | Secret JSON array of paired school tuples, example below |
| `BACKUPS_ENABLED` | `false` |
| `TENANT_BACKUPS_ENABLED` | `false` |
| `CLOUD_BACKUP_MODE` | `off`; the Phase 4 vault remains a separate service |
| `LICENSE_MODE` | `off`; do not copy issuer keys or enable owner/issuer mode |
| `SELF_REGISTRATION_ENABLED` | `false` |

Secure cookies are enforced by receiver mode. Keep the portal and API on that one HTTPS origin; do not split them across unrelated default Render domains. Render terminates public TLS; do not disable certificate verification. Default TCP health probes avoid host-header differences; `/api/health` is available for HTTP health probes configured with the exact public host. A healthy process does not imply a fresh school snapshot: monitor the authenticated sync status separately. If using a custom domain, use that same canonical origin on the receiver and each source. Allow outbound database TLS only to the managed database and restrict the database network allowlist to the service's outbound addresses. Do not expose a MongoDB listener from a school or configure router port forwarding.

```json
[{"schoolId":"<existing 24-character school ObjectId>","schoolCode":"<existing permanent SCH-UUID code>","sourceId":"<stable new UUID for this source>","key":"<independent random 32-byte base64 secret>"}]
```

Provision the same tuple securely on the paired Main Server using `CLOUD_SYNC_MODE=source`, `CLOUD_SYNC_URL=<exact receiver HTTPS origin>` and `CLOUD_SYNC_PEERS=<its own tuple array>`. Leave its MongoDB URI bound to `127.0.0.1`, its existing licensing and backup settings intact, and `CLOUD_PORTAL_STATIC` unset/false. Only the Main Server needs outbound HTTPS; LAN clients do not push. Restart services only in a separately approved rollout, then the owner enables remote access in Cloud Sync. Share the displayed school-specific `/portals?school=<schoolId>` URL; the URL is an identifier, not an authentication secret. Students/parents use their existing synchronized credentials.

Do not use a local database tunnel, change MongoDB bind addresses, bypass TLS, publish peer keys, or enable cloud receiver mode on a live installation. Receiver reset, pairing rotation, database replacement and conflict reconciliation require an operator-reviewed plan; automatic retries never overwrite an ordering conflict. Retain local encrypted backups and the separate Phase 4 cloud-vault recovery workflow.

## Focused validation

`node --test --test-concurrency=1 backend/test/cloudAccess.test.js backend/test/cloudAccessUi.test.js backend/test/cloudSync.test.js` uses temporary static/browser fixtures and isolated in-memory replica-set databases only. Covers queue replay and automatic reconnect, pairing/isolation, stale reads, secure remote authentication, license metadata, prohibited writes, same-origin hosting and desktop/375px/320px hide/reconnect flows. `npm run lint` checks syntax/hooks. No production database, installer build, push or deployment is needed.
