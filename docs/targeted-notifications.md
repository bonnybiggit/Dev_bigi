# Private messages and targeted notifications

The existing notification bell, read receipts, offline read queue, announcement records and cloud sync are reused. No installer build, push, production pairing or deployment was performed.

## Recipient rules

Administrators can select recipient roles, optional classes and optional individual accounts in Announcements. These selectors **intersect**: a selected person must match the selected role and class scope. Empty class/individual selections retain the existing whole-role audience. Existing single-class session/term/subject/arm notices still work. Only active same-school classes/accounts are accepted, with up to 100 selected classes and 200 individual accounts. The picker offers the first 2,000 active school accounts; recipient IDs are not included in recipient feeds. Changing roles does not silently broaden an existing individual selection: incompatible selections must be removed before saving.

Teachers retain their current assigned-class/subject publishing permissions and cannot use the administrator-only selectors or send owner messages. Student/parent eligibility follows current enrolments, active arms and verified guardian links. Details, bell entries, unread counts and read actions recheck the same permissions. Automatic payments, published results, homework, attendance and timetable notifications retain their existing student, child, teacher-assignment, publication and fee-clearance checks; no school-wide automatic broadcast is added.

## Private owner messages

The configured licensing owner uses **Owner Console → selected school → Private administrator messages**, re-entering their current password. Choose registered administrators or leave the selection empty for all administrators of that school. Externally registered offline schools support the all-administrators audience because the issuer does not have their local account directory. Local schools deliver immediately through their existing announcement feed and bell. Administrators can read and mark these messages, but cannot edit them or use announcement-management routes to change them. Only the configured owner can send or withdraw them. Owner history is retained; at most 200 unexpired published messages per school are collected in one bounded snapshot.

For a separate customer installation, the existing licensing issuer supplies a signed, request-bound private inbox snapshot. A current signed license **alone is insufficient** to collect it. Configure the following additional secret setting securely on the issuer and the paired Main Server:

```text
OWNER_MESSAGE_PEERS=[{"schoolCode":"<existing SCH-UUID code>","installationId":"<customer's stable installation UUID>","key":"<independent random 32-byte base64 secret>"}]
```

Each school needs a distinct key. Use a separate secret from license signing, cloud sync, cloud backups and email. The issuer can hold multiple school pairings; each Main Server needs only its own pairing. The Main Server retains `LICENSE_MODE=verifier`, the trusted public licensing key, its installed current license and its existing public HTTPS `LICENSE_ACTIVATION_URL`. Never ship signing/private issuer credentials to a customer. Do not configure this secret on the read-only student/parent receiver. Desktop runtime forwards only this explicitly supported setting alongside its existing supported settings. The setting defaults to no pairings; remote private-message collection stays disabled until provisioned.

An administrator's normal bell refresh schedules background collection at most once per minute per school. A separate HMAC proof binds the school, installation, license, request nonce and time. The issuer checks its current license ledger and school status; its signed `BSM1` response is bound to that same installation/nonce and expires after five minutes. HTTPS uses the existing public-host validation and certificate checks. Imports are transactional, retain message timestamps/read identity, and cannot overwrite another school's records or a normal local announcement. Imported actor references use the local school owner for backup portability while retaining the signed owner's displayed name.

The Main Server stores collected messages in the existing school announcement collection. Internet failure leaves that last collected copy available over the school LAN, without blocking navigation or record reads. Read receipts and queued read actions use the existing per-school/account/role cache. Withdrawal and expiry remove messages from eligible feeds; offline machines learn withdrawals on their next successful collection. No system can apply a revocation that has not reached an offline machine. Local account deactivation, school suspension and role/guardian changes remain enforced by the local server.

## Cloud and data boundaries

The Phase 5 receiver remains read-only for students and parents; this change does not expose remote administrator access. Private owner messages, administrative-only notices, issuer mailbox tables and pairing secrets are excluded from its projection. Student/parent announcement selectors survive synchronization. Individual targets that are absent from the portal account projection cause that notice to be excluded, never widened to everyone. Signed receiver snapshots reject owner-authored/private notices and foreign recipient/class references. Existing cloud freshness checks and local read caching remain in force.

School backups reuse the existing announcement inventory and now validate the added class/account selector relationships. No existing announcement, account, read receipt, license or school record is migrated or deleted by startup. Owner mailbox and audit data stay in the issuer's existing private licensing namespace; the customer receives only its own inbox. MongoDB remains local-only on customer installations; collection uses outbound HTTPS and never exposes a database listener.

## Focused verification

The announcement suite covers role/class/individual intersections, foreign targets, teacher restrictions and class-transfer revocation. Owner-message tests use isolated replica-set data to cover owner/password checks, recipient isolation, external schools, license-plus-pairing authentication, signed collection, replay/tampering rejection, withdrawal, offline retention and read identity. Cloud-sync tests verify selector preservation and private-message exclusion. Existing offline cache and targeted automatic-notification tests are reused. No production requests, emails, builds or deployments are needed.
