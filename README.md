# Jaanify Admin

A separate responsive Next.js administration portal for Jaanify. It does not modify the Android/iOS repository, deploy any rules or write to production during installation/build. This repository contains no live data or credentials.

## Run locally
- Install Node.js 24 (or a supported Next.js LTS runtime), then run `npm ci`, `npm run dev`.
- Open http://localhost:3000. Without Firebase configuration, the secure login shows a configuration-required notice.
- `npm test`, `npm run typecheck`, `npm run build` verify the code; the domain tests are not end-to-end Firebase tests.

## Configure safely
1. Start with a separate staging Firebase project. Add a Firebase **Web** app and copy its public configuration into .env.local using .env.example. Set FIREBASE_PROJECT_ID to the exact same project as NEXT_PUBLIC_FIREBASE_PROJECT_ID.
2. Enable Firebase Authentication Email/Password and configure authenticator-app (TOTP) MFA for staff with Identity Platform. This interface supports TOTP MFA challenge; enrollment must be completed via your verified staff enrollment workflow. Do not disable MFA for production.
3. Run the server with least-privilege Google Application Default Credentials. Prefer a dedicated service identity on a managed Google host (Cloud Run/Firebase App Hosting). For local use, set GOOGLE_APPLICATION_CREDENTIALS to a private credential file outside the repository. Never put this file or private keys in client variables or GitHub. Only deploy over HTTPS; allow the final admin domain in Firebase Authentication.
4. Create a verified staff account separately, enroll MFA, then use the operator-only script to set its staff claim. This is a privileged, explicit change:
   `node scripts/set-staff-role.mjs YOUR_STAFF_UID owner --confirm`
   Set FIREBASE_PROJECT_ID and ADC in the shell first. Roles: owner, billing, support, kyc, revoke. The script preserves other claims and revokes refresh tokens. This portal uses distinct jaanifyStaff/jaanifyStaffRole claims, not legacy admin privileges.
5. Keep ADMIN_WRITES_ENABLED=false until security and data-mapping tests pass. Read-only is the default. Server validates ID token, revocation, verified email, MFA and role on every call. Staff owner can access all available sections; individual roles are scoped.
6. Deploy into the chosen hosting project and attach admin.jaanify.com after DNS/HTTPS is verified. Do not enable real writes or upload credentials to a public repo.

## Current features
- Responsive login, role-aware dashboard and paginated live directory.
- Manual membership grant/extend/revoke with exact user UID lookup, a verified external payment reference or complimentary activation, duration and reason. Duplicate transaction references are rejected transactionally; audit entry records actor and action. No funds are processed, receipt data uploaded or card/bank credentials collected.
- Existing support ticket queue and status update with audit. Account deletion requests must be processed separately by the reviewed deletion service; resolving a ticket does not delete data.
- Existing KYC queue displays metadata only. It does not load identity documents or make verification decisions.
- Audit log and manual payment ledger. No private chats, photos or messages from personal chat threads are exposed.

## Data contract and production gates
Reads existing `userDirectory`, `userVerifications`, `supportTickets`; support metadata updates are server-side and optional. Verify the actual deployed schemas and staff access on staging before enabling writes. New admin-only collections: `adminMemberships` (UID document), `adminPaymentRecords` (hashed external reference or unique complimentary record), `adminAudit`. Deny all client access by default to those collections. Admin SDK bypasses Firestore rules; IAM and API role checks are essential. Never deploy a wholesale replacement of the existing Firestore rules.

Manual membership records are deliberately separate from `coupleEntitlements` (Google Play). The native clients do **not yet** consume them. Before enabling real manual membership benefits, implement a server-verified entitlement endpoint that merges storefront and manual access, checking status, expiry, revocation and tier. Do not overwrite the store's verified entitlement. The manual records do not trigger auto-renewal or notifications. Expiry is checked when records are read; the future entitlement endpoint must enforce it for feature access. Never direct Play app users to external payment methods for digital features unless eligible and enrolled under Play policy. Record only independently arranged external payments.

Still pending: deployment with actual Firebase credentials, staging integration tests, Google Play Billing in the native app, native membership entitlement integration, KYC document review workflow, account deletion processing, moderation/rewards/push controls. This is an initial operational portal, not a fully deployed production system.

## Release verification
Verify non-staff denial, role boundaries, revoked sessions, MFA, wrong project, disabled writes, duplicate payment reference, same-plan extension, expiration and revocation, concurrent grants, support updates, and audit creation in staging with synthetic accounts. Review data retention, least privilege, backups, staff offboarding and rate limiting before production. Restrict hosting access where possible.
