# Registration email delivery and recovery

Opening the OTP screen means the issuer queued a message, not that Resend delivered it. The issuer outbox worker runs immediately at startup and every 60 seconds. Render free services can sleep; an external adapter may also need to wake. Provider acceptance does not guarantee inbox delivery. Check spam, domain authentication and Resend delivery/bounce events.

The issuer requires `SELF_REGISTRATION_ENABLED=true`, `LICENSE_MODE=issuer`, `SELF_REGISTRATION_PACKAGE_ID=standard`, `REGISTRATION_OTP_SECRET`, `EMAIL_ADAPTER_URL=https://<adapter-service>/api/email/send` and `EMAIL_ADAPTER_TOKEN`. Self-registration enables the email worker through `readRegistrationConfig`; `EMAIL_NOTIFICATIONS_ENABLED=true` also enables notifications. Keep the existing OTP secret to decrypt queued jobs. Keep the issuer public/private key pair and installation identity unchanged.

The adapter is a Render Web Service with repository root as its service directory: build `npm ci`, start `npm run start:email-adapter -w backend`. It requires `MONGODB_URI`, `EMAIL_ADAPTER_TOKEN` matching the issuer, `RESEND_API_KEY`, `EMAIL_FROM` on a verified sending domain, and Render's `PORT`. Its health endpoint is `/health`. Issuer and adapter may use separate databases. No adapter credentials belong in the desktop installer or frontend.

## Safe live investigation

Read-only inspection on 7 December 2026 reached the dedicated `bigischool_issuer-1` database through the existing connection. Its email outbox contained one OTP job created on 4 December, now `cancelled`, with a processing-attempt counter of four and a ten-minute expiry. There were no `_resendDeliveryReceipts` rows in that database. This confirms a queued OTP expired after unsuccessful processing, but does not identify the adapter/provider rejection: the adapter could use a different database. No authenticated Render logs or Resend dashboard access was available. Older deployed code retains only a generic delivery error. The exact live cause remains unconfirmed. Evidence with no recipients/codes/credentials: `.local/issuer-email-diagnostics.json`. Do not trigger another real registration merely to diagnose it.

The local system DNS lookup failed; a process-local public-DNS retry succeeded without changing Windows DNS. This is not evidence that Render has the same DNS issue. Discovery of other databases was unavailable with the current credentials, so the adapter database and provider receipts could not be confirmed.

Resend's [official error reference](https://resend.com/docs/api-reference/errors) documents sender-domain and testing-recipient restrictions under HTTP 403 `validation_error`. These are checks for the operator, not a confirmed diagnosis of this incident. Do not rotate keys or change DNS/domain configuration without evidence and separate authorization.

From a trusted checkout with dependencies, set the intended service's existing `MONGODB_URI` through a secure environment manager, then run:

```powershell
node backend/src/scripts/emailDiagnostics.js
```

Run separately against the issuer and adapter databases if different. The script does not load local `.env`, send mail, create indexes or mutate records. It prints only queue counts, dates, states and safe error codes. It excludes recipients, sealed messages, OTPs, credentials and provider message bodies. Older deployed versions may not have the new error-code fields. Do not paste URIs or tokens into commands or reports.

Check the issuer Render logs for the outbox-worker unavailable message, confirm the worker starts in `server.js`, and inspect matching adapter logs and Resend's Emails dashboard privately. A queued row with zero attempts points to a stopped/disabled/sleeping worker. Repeated attempts with no adapter receipt suggest URL, authentication, DNS/TLS or adapter availability; 401 means the tokens do not match. Adapter receipts with provider 401/403 suggest API key permissions or an unverified sender; 429 indicates provider rate/quota limits, and 422 indicates invalid email content/configuration. Consult the safe provider code and private Resend event before deciding. A `sent` receipt records provider acceptance, not delivery: inspect bounce/suppression/domain events. Never log response bodies or expose recipients in shared diagnostics.

## Client recovery contract

The issuer origin guard must explicitly allow originless backend calls to registration `status` and `challenge`, in addition to registration, `verify` and `complete`. This exemption applies only in issuer mode and with no Origin header; untrusted browser origins and other routes stay blocked. Duplicate email responses use the fixed `REGISTRATION_EMAIL_IN_USE` code. The desktop transport forwards only this known code, never arbitrary upstream text. These source fixes do not change the already-built 0.3.2 executable; the bundled desktop error-display improvement needs a later separately approved installer update.

`POST /api/registration/challenge` accepts the current registration/challenge IDs and optional replacement email or registration details. It invalidates prior challenges and changes the pending account atomically with enqueueing the replacement email. There is a server-enforced 60-second cooldown plus per-registration, recipient and IP limits. `POST /api/registration/status` exposes only the matching pending registration's recipient, countdown and coarse delivery state. Possession of both unpredictable IDs is required. Verification attempts are capped at five per challenge, and completed registrations cannot change email.

Back navigation retains form values in component memory only; passwords are cleared after successful registration. Changing details requires saving and receiving a new code. Registration email changes do not change existing school accounts. Superseded queued messages are cancelled by outbox eligibility; a message already accepted by a provider cannot be recalled, but its code will no longer verify.

The issuer endpoints and adapter diagnostics require a separately approved server deployment. Rebuilding the desktop does not update Render. Until the issuer is updated, existing verification works and new recovery actions show an explicit service-update message. No deployment is performed by the installer build.

## Authentication-only adapter check

A separately authorized authentication-only check can submit malformed JSON to the adapter's `/api/email/send`: unauthenticated requests must return 401, while correctly authenticated requests must reach parsing and return 400 `Invalid email request.`. Do not submit a valid email payload. Authentication runs before JSON parsing; parsing fails before delivery, so this check cannot create an email, delivery receipt, outbox job or Resend request. An authenticated request increments only the adapter's in-memory request limiter. A missing-authentication 401 alone cannot prove that the issuer and adapter tokens match.

Keep existing tokens in a trusted process environment or protected local storage, never in command-line arguments, chat, Git or logs. Diagnostic helpers, outputs, private token files and account-maintenance artifacts remain local and are excluded from this registration-fix commit. No new token is generated by these fixes.
