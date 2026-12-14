# Phase 6: licensing, registration and secure updates

Prepared and verified locally on 11 December 2026. No live records, commercial keys, email accounts, installer, deployment or production configuration were changed. Earlier offline/LAN, cloud sync, backup and owner-isolation work is retained.

## Verified application behavior

| Flow | Existing behavior retained and checked |
| --- | --- |
| Trial registration | Email verification is required before atomic school/account provisioning and a single seven-day self-service trial. Retries retain the same registration identity; duplicate email, expired/used codes and exhausted attempts fail safely. |
| Paid licensing | The designated platform owner records a manual payment and issues a school/installation-bound Ed25519 license through Owner Console. Payment amount, currency, school and unused receipt must match; allocation and issuance are atomic and idempotent. No payment gateway or automatic charge is implied. |
| Activation | Online activation codes are hashed, expiring and school/installation-bound; the response is verified locally. Signed offline import works without the issuer once the license file is supplied. Customer installations contain the public licensing key only. |
| Renewal | Renewal extends expiry, preserves permanent school identity and price history, rejects older serials/replays, and restores writes. Changing installations requires a signed transfer. |
| Expiry | Existing seven-day grace remains, including trials. After grace, school records become read-only; views, permitted exports, password recovery and encrypted backups remain available. Clock rollback and corrupted license files fail closed. Recovery does not roll back current license/clock state. |
| One-term pilot | The owner chooses explicit term dates and a free trial license. Extensions must retain the installation, extend expiry and retain the original start; the complete pilot, including extensions, cannot exceed 366 days. A shortened or reset pilot cannot bypass this cap. Actual school-term dates must be selected by the owner. |
| Email | Verification, resend/navigation, durable retry/idempotency, authentication, fixed sender and safe error messages are checked with mocked mail delivery. Existing renewal reminder queuing remains enabled only on the configured issuer. Provider acceptance is not proof of inbox delivery. |

The pilot cap is a source fix; no existing signed license or school record is rewritten. Two older licensing assertions were aligned with Phase 1: platform-owner sessions are rejected on customer installations before reaching license-write enforcement.

## Secure software updates

The existing desktop installer, public configuration boundary, HTTPS validation and data-preserving installation workflow are reused. **Application → Check for secure updates** is local to the desktop menu; no renderer IPC or LAN endpoint can request arbitrary downloads or execute programs. There is no automatic installation or background update dependency for school operation.

`desktop/update-config.json` is intentionally disabled with three empty values. To enable a future release, provision only:

| Public configuration field | Required value |
| --- | --- |
| `manifestUrl` | Public HTTPS URL for a signed stable-release JSON feed, with no credentials/query/fragment |
| `publicKey` | Dedicated Ed25519 SPKI PEM **public** update-verification key; keep its private counterpart outside the repository, application and Render services |
| `certificateSha256` | Lowercase 64-character SHA-256 of the trusted Windows publisher certificate's DER bytes, not its common SHA-1 thumbprint |

The feed must return exactly `{"token":"BSU1.<payload>.<signature>"}`. Payload is base64url of the UTF-8 JSON object below. Signature is base64url of the Ed25519 signature over the literal UTF-8 bytes `BSU1.` followed by the encoded payload. License signing tokens cannot be substituted because the signing context and key are separate.

```json
{
  "version": "0.4.0",
  "channel": "stable",
  "platform": "win32",
  "arch": "x64",
  "url": "https://updates.example.org/BigiSchool-0.4.0.exe",
  "size": 123456789,
  "sha256": "<64-character lowercase SHA-256 of the final signed installer>",
  "publishedAt": "<UTC ISO timestamp>",
  "expiresAt": "<UTC ISO timestamp, no more than 30 days after publication>"
}
```

The example is a format illustration, not an actual release. Manifest and installer must share the configured HTTPS origin; DNS is checked for public IPv4 addresses and pinned per request, TLS hostname/certificate checks remain enabled, and redirects are rejected. Manifest size, installer size (maximum 1 GiB), platform/architecture, stable semantic version and expiry are bounded. Equal/older versions cannot replace the installed version. Expired feeds need a newly signed manifest.

The user chooses whether and where to download. Bytes are written to an exclusive random temporary file and checked against the signed size and SHA-256. Windows `Get-AuthenticodeSignature` must report `Valid` and the signer certificate must match the pinned SHA-256. The destination must be a new `.exe`; existing files are never overwritten. Failed partial files are removed. The application saves but never launches the verified installer. Take a current encrypted backup, close BigiSchool, then install manually using the existing data-preserving installer. MongoDB/data-engine migrations are a separate operation and must not be bundled into an ordinary update.

The future build copy list includes the verifier and its public configuration; no build was run. Existing releases do not gain these source changes until a separately approved build and distribution. If code-signing validation cannot complete (including unavailable trust/revocation information), do not weaken verification. School operations stay available offline/LAN. Certificate/key rotation needs a trusted transitional release; do not silently replace pins in already-installed software.

## Remaining production configuration

1. **Licensing issuer:** retain a dedicated HTTPS issuer and durable MongoDB replica set, separate from the Phase 4 vault and Phase 5 read-only receiver. Set `NODE_ENV=production`, `MONGODB_URI`, a unique `JWT_SECRET`, exact `FRONTEND_ORIGIN`, `LICENSE_MODE=issuer`, stable `LICENSE_INSTALLATION_ID`, matching Ed25519 `LICENSE_PUBLIC_KEY`/`LICENSE_PRIVATE_KEY`, and the designated `LICENSE_OWNER_ID`. Keep signing secrets in the service's secret manager. Confirm active package ID, trial policy, currency, price in minor units and actual term dates. Customer desktop configuration remains verifier-only; never copy issuer secrets to it.
2. **Registration and reminders:** set `SELF_REGISTRATION_ENABLED=true`, `SELF_REGISTRATION_PACKAGE_ID=<enabled package>`, `EMAIL_NOTIFICATIONS_ENABLED=true`, independent strong `REGISTRATION_OTP_SECRET`, `EMAIL_ADAPTER_URL=https://<adapter>/api/email/send` and matching secret `EMAIL_ADAPTER_TOKEN`. Confirm the exact frontend/issuer origins and public customer configuration; use the existing local registration proxy instead of exposing backend credentials in a browser. Offline school use continues after provisioning/activation; new registration, email delivery and online activation need internet.
3. **Email adapter:** use its separate entry point `npm run start:email-adapter -w backend`, dedicated durable receipt database, `EMAIL_ADAPTER_TOKEN`, `RESEND_API_KEY`, and `EMAIL_FROM` on a verified sender domain. Configure SPF/DKIM and review bounce/suppression events in the provider. No real email was sent during verification. Follow [the existing email recovery guide](email-delivery-recovery.md) before any separately authorized production delivery check; see [Resend domain verification](https://resend.com/docs/dashboard/domains/introduction).
4. **Render:** use always-on services for the issuer/outbox worker and adapter, with `PORT` provided by Render, HTTPS and appropriate database network allowlists. Issuer health is `/api/health`; adapter health is `/health`. Disable automatic deployment until approved. Queues, payment/license ledgers, OTP state and adapter receipts need durable managed MongoDB storage; do not put them on ephemeral service filesystems. Free services spin down after inactivity and filesystem changes are lost on restart/redeploy: [Render limits](https://render.com/docs/free). No school MongoDB listener is exposed or forwarded; local MongoDB stays on localhost. Existing backup-vault and remote-portal settings remain in [Phase 4](phase-4-backup-and-render.md) and [Phase 5](phase-5-cloud-sync-and-render.md).
5. **Release signing/distribution:** obtain an appropriate trusted Windows code-signing certificate and configure the existing electron-builder signing mechanism, publisher and timestamp service in a protected release environment. Require successful signing for production (`forceCodeSigning=true` in the separately approved release configuration); the current general development configuration does not require it. Keep update Ed25519 private keys and Windows signing credentials outside customer files. After an approved future build, sign the installer first, calculate its final size/hash, independently verify its Windows certificate, sign the bounded manifest and publish both under the pinned HTTPS origin. This phase neither creates keys nor publishes an update. Consult [Electron code signing](https://www.electronjs.org/docs/latest/tutorial/code-signing).

Production readiness still requires a separately authorized end-to-end registration email delivery check and verification of an actual signed installer/certificate. Unit tests use synthetic installer bytes and mock publisher verification; no claim is made that the currently retained installer is signed, deployed or update-ready.

## Focused checks

Use the existing licensing, owner-console, registration/boundary/navigation and Resend-adapter tests plus `desktop/test/updates.test.cjs`, `desktop/test/customer-config.test.cjs` and `desktop/test/environment.test.cjs`. Mongo fixtures are temporary isolated replica sets; emails and update downloads are mocked. Run lint only after edits. Do not rebuild, push, deploy, send production mail or restore live data as part of these checks.
