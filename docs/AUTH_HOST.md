---
title: Auth host rulings
description: "The choices auth-forge makes where forge leaves them to the auth host, each threat to this host with its evidence, and why the browser set runs on fixed ports."
defers:
  - node_modules/@y-core/forge/docs/AUTH_CENTRAL.md
  - node_modules/@y-core/forge/docs/AUTH_ADMIN.md
  - node_modules/@y-core/forge/docs/AUTH_MOUNTING.md
  - node_modules/@y-core/forge/docs/AUTH_FLOWS.md
  - node_modules/@y-core/forge/warden/canon/apps/BOUNDARIES.md
  - node_modules/@y-core/forge/warden/canon/shared/AGENT_GUIDE.md
---

# Auth host rulings

## 1. Session data lives in the signed cookie

**The auth host shall mount forge's visitor session with cookie storage, and shall bind no KV namespace for session data.** The signed-in session is
its D1 `auth_sessions` row whatever the storage (`AUTH_MOUNTING.md` §1), so a KV store would add no revocation and hold only visitor state.

**The cost is that the address a visitor typed is readable in their cookie until sign-in completes.** The cookie is signed and `httpOnly`, but not
encrypted (`AUTH_MOUNTING.md` §1). That is one reason no log may capture the `Cookie` header (§5).

**The ruling holds while every cookie stays under the 4096 bytes a browser keeps of one `Set-Cookie`.** `tests/seam/auth.test.ts` ›
`auth host session cookie size` asserts it. If a forge release outgrows the limit, session data moves to KV storage (`SECURITY_HARDENING.md` §9c).

## 2. Rate limits for each guard group

**The auth host shall limit each guard group through the Workers rate-limit binding that this table assigns to it.** `wrangler.jsonc`'s
`ratelimits` sets each limit and period.

| Binding | Groups | Reason |
| --- | --- | --- |
| `AUTH_LIMITER` | `auth` and `account.emailChangeConfirm` in `createAuthGuards`, and the approval prompt when it is mounted | Each request can send mail, or spend a guess at a code or a link's token. It is the tightest, because an account's own guess budget does not bound a caller who asks across many accounts (`AUTH_FLOWS.md` §8). |
| `FRONT_LIMITER` | `account` in `createAuthGuards`, and `createAuthIssuerGuards` | It is the loosest, because every relying app sends its visitors to the front channel for each sign-in and step-up. The account pages share it, because each mutation there already demands a fresh step-up. |
| `ADMIN_LIMITER` | `admin` in `createAuthGuards`, and `createAuthIssuerAdminGuards` | It covers every page of the admin console and each write on them, and `/admin/elevate`, which a signed-in user who is no administrator can also reach. |

**`src/auth/app/auth.ts` keys `account.emailChangeConfirm` by name.** Unkeyed, it inherits `account`'s `FRONT_LIMITER`
(`SECURITY_HARDENING.md` §4e).

**Each limit counts per client IP and per route, not per group**, so one page's budget never closes another page. `tests/seam/auth.test.ts` ›
`auth host rate limits` asserts it, and an absent binding's `503`.

**An absent or failing limiter refuses the request with `503`** (`WORKERS_PLATFORM.md` §3b, `SECURITY_HARDENING.md` §4b). The auth host records
no fail-open exception for any limiter (`BOUNDARIES.md` §5d). `src/app/middleware.ts` declares each binding optional, so an absent one closes only
the routes it covers.

## 3. CSP `form-action` adds each client per request

**The auth host serves forge's default `form-action 'self'`, and sets no static list of relying-app origins.** A static list would widen
every page for nothing, because forge adds the matched client's origin to the page that submits the form (`SECURITY_HARDENING.md` §2h). Which pages
add which origin is forge's (`AUTH_CENTRAL.md` §2c, §10). `tests/seam/auth.test.ts` › `auth host security headers` asserts both on this host.

**The host sets `journey` in `src/auth/app/auth.ts`, over the routes and stores `registerAuthIssuer` is given.** Without that option, forge can
neither add the journey client's origin nor name the app on the auth pages.

## 4. First administrator through the approval code

**The auth host shall claim its first administrator through forge's approval, with the `ADMIN_APPROVAL_CODE` secret as the approval's code.** The
claim succeeds only while no administrator exists (`AUTH_ADMIN.md` §1). An unset or empty secret closes it.

**A code left in place is a standing risk: if the last administrator is ever lost, anyone who holds it can claim the role.** The operator shall
therefore delete it after every claim. To claim the first administrator, or to recover from the loss of every administrator:

1. From the host, set the code with `forge cf secret set ADMIN_APPROVAL_CODE --remote`.
2. Sign in, open `/admin/elevate`, enter the code at the approval prompt, and claim the role.
3. From the host, delete the code with `forge cf secret delete ADMIN_APPROVAL_CODE --remote`.
4. Run `forge cf secret status --remote`. It reports the secret as `optional absent`, which is settled: `--check` passes, and a deploy gains no
   step.

**The operator shall not set or delete the code through `wrangler`.** Every operation on a declared secret goes through forge's secret tooling,
which refuses to delete one inside a workspace.

**In development, the claim is open under `forge cf dev --tests`, whose committed fixture sets the code.** Without `--tests` it opens only when
`.forge/secrets/provided.json` sets `ADMIN_APPROVAL_CODE` (the forge cf README, "Running the app locally").

## 5. Logging excludes addresses, codes and secrets

**`BOUNDARIES.md` §4a binds every log this Worker writes, the notifier's and the mail transports' included.** Those two hold an account's address,
its emailed code and its single-use link at once, so they are where a leak would start.

**The one exception is forge's `createLoggingMailTransport`, in the armed development build only.** Nothing delivers mail there, so its log record
is the delivery, code and link included. `src/app/relax.dev.ts` is its only importer. The module resolves only under the `forge-dev` and `bun`
conditions, so no production bundle can hold it (`APP_ARCHITECTURE.md` §1c).

**The dev mailbox is the only other reader of a message's code, and it is a route, not a log.** The armed build serves it at `GET /__dev/mail`, so a
browser suite reads a sign-in code over HTTP. Its bearer token is the `DEV_MAILBOX_TOKEN` secret. What the route answers is forge's (the forge mail
dev README, "The dev mailbox").

**The mailbox is open under `forge cf dev --tests`, whose committed fixture sets the token.** Without `--tests` it opens only when
`.forge/secrets/provided.json` sets `DEV_MAILBOX_TOKEN`.

**Email Service's "Email preview" shall stay off for `auth-forge.com`.** It stores each sent message, code and link included, for anyone who can
read the account's dashboard. No test can see the setting, so the operator turns it off
([`DEPLOYMENT.md`](./DEPLOYMENT.md#2b-mail-domain-and-recipients) §2b).

**The auth logger shall mask what the request logger masks, except the key `code`.** In its records `code` is an error code, the mail
provider's or an auth store's, which an operator needs to see why no mail arrived or a store call failed.
`src/app/config.ts` holds both policies, and `tests/unit/log-redaction.test.ts` asserts them.

**No log shall capture a request's `Cookie` header.** Under cookie storage it carries the session token and the address a visitor typed (§1).

## 6. Hourly purge of expired auth rows

**The auth host shall run its scheduled handler hourly, calling `purgeAuthEphemera`, `purgeStaleTotpSecrets`, `purgeAuthClientEvents` and
`purgeAuthClientInvitations`.** An hourly cadence is enough, because every read checks a challenge's, nonce's, session's or invitation's expiry
against the clock. What each call deletes, and how long it keeps a row, is in that function's TSDoc and its options'.

**A failed purge shall not stop the ones after it.** Each deletes rows of its own, so one fault would otherwise hold back every later deletion.
`tests/seam/worker.test.ts` › `scheduled` asserts it.

**The purge shall hold to a query budget**, so that an hourly run stays cheap as live rows accumulate. `tests/query-budget.ts` declares it, with the
reason for each allowance, and the gate's `db:queries` step measures it.

**The authenticator-app purge shall use an idle period of 90 days**, set as `TOTP_SECRET_IDLE_MS` in `src/app/config.ts`. It is allowed only because
the authenticator app is mandatory (§7), so an owner whose secret is dropped is sent to re-enroll.

## 7. Hostname and passkey RP ID

**The production hostname is `auth-forge.com`: the origin is `https://auth-forge.com`, and the passkey RP ID is `auth-forge.com`.**

**The issuer sends that configured origin as `iss`, never the request's.** Behind a proxy or a custom route, a relying app then still sees the
issuer it states (`AUTH_CENTRAL.md` §2). `tests/seam/auth.test.ts` › `the code redirect's issuer` asserts it.

**The RP ID shall not change once a passkey exists**, because a change leaves every registered passkey unusable (`AUTH_CENTRAL.md` §9). The strict
wiring of `#app/relax` therefore pins it, and no environment value moves it. Only the armed development build relaxes it, to the hostname it serves,
so a passkey registered there never reaches production.

**No other host under `auth-forge.com` shall serve pages.** The RP ID is the apex, so it admits ceremonies from every subdomain
(`AUTH_CENTRAL.md` §9).

**Every build offers the passkey at `optional`, beside the mandatory authenticator app.**

**The deployed Worker shall be reachable only at `auth-forge.com`.** A `workers.dev` or preview address would be a second origin, where the forms
and the passkeys fail. `tests/unit/exposure.test.ts` asserts it, and that `env.dev` and `env.test` have no route.

## 8. Security checklist of threats and evidence

**Each threat to this host has one row, which cites the ruling that owns its control and the suites that hold it.** Suites and the "forge:" marker
read as [`GUARD_COVERAGE.md`](./GUARD_COVERAGE.md#1-rows-suites-and-markers-in-this-map) §1 sets out, with each forge file's full path. Which suite
covers each guard on each route is [`GUARD_COVERAGE.md`](./GUARD_COVERAGE.md)'s.

| Threat | Control | Evidence |
| --- | --- | --- |
| Open redirect | `AUTH_CENTRAL.md` §2 for the `redirect_uri` and `AUTH_CENTRAL.md` §10 for the post-logout URI; forge's `authReturnPath` for the same-origin `?next=` return-to | `tests/seam/auth.test.ts` › `auth host security headers`. forge: `/src/forge/src/auth/web/options.test.ts` › `authReturnPath`. The input-validation row of [`GUARD_COVERAGE.md`](./GUARD_COVERAGE.md#5-issuer-front-channel) §5 |
| Code interception or replay | `AUTH_CENTRAL.md` §2 | The input-validation row of [`GUARD_COVERAGE.md`](./GUARD_COVERAGE.md#5-issuer-front-channel) §5. forge: `/src/forge/src/auth/issuer/binding/endpoints.test.ts` › `token`. forge: `/src/forge/tests/workerd/auth-issuer-stores.workerd.ts` › `codes` |
| Client-secret leakage | `AUTH_CENTRAL.md` §3 | `tests/seam/worker.test.ts` › `AuthBackChannel`. forge: `/src/forge/src/auth/clients/secret.test.ts` › `hashClientSecret`. forge: `/src/forge/tests/workerd/auth-back-channel.workerd.ts` › `client authentication` |
| `/signout` CSRF | `AUTH_MOUNTING.md` §1: the `csrf` policy covers the whole mount | forge: `/src/forge/src/auth/issuer/front/signout.test.ts` › `/signout — the confirm page`. The CSRF and origin rows of [`GUARD_COVERAGE.md`](./GUARD_COVERAGE.md#5-issuer-front-channel) §5 |
| Clickjacking | `AUTH_CENTRAL.md` §2a | `tests/seam/auth.test.ts` › `auth host security headers` |
| Account enumeration | `AUTH_FLOWS.md` §2b | forge: `/src/forge/src/auth/flows/signin.test.ts` › `createSigninFlow — anti-enumeration on request` and `createSigninFlow — anti-enumeration on complete`. forge: `/src/forge/src/auth/flows/decoy.test.ts` › `the decoy against the SQL store` |
| OTP-email DoS | `AUTH_LIMITER` on each sign-in route (§2); a Turnstile token on every form that mails a code, `AUTH_MOUNTING.md` §8; the account's issue cooldown and guess budget, `AUTH_FLOWS.md` §8 | The rate-limit and input-validation rows of [`GUARD_COVERAGE.md`](./GUARD_COVERAGE.md#2-sign-in-group-under-auth) §2. forge: `/src/forge/src/auth/factors/email-otp.test.ts` › `createEmailOtpFactor — issuing` |
| Cross-app confusion | `AUTH_CENTRAL.md` §2, §4 | forge: `/src/forge/src/auth/issuer/binding/endpoints.test.ts` › `token`. forge: `/src/forge/tests/workerd/auth-central.workerd.ts`, its case on one app's session at another app |
| Grant or cache lag | `AUTH_CENTRAL.md` §6 | forge: `/src/forge/src/auth/relying/services.test.ts` › `createAuthRelyingServices — construction`. forge: `/src/forge/tests/workerd/auth-central.workerd.ts`, its case on a revoked grant |
| Deletion-feed cron gap | `AUTH_CENTRAL.md` §7; this host's hourly purge, §6 | forge: `/src/forge/tests/workerd/auth-central.workerd.ts`, its case on a cursor below a purged tombstone. forge: `/src/forge/tests/workerd/auth-ephemera.workerd.ts` › `the tombstone sweep` |
| Admin takeover | The first-administrator claim opens only while no administrator exists and the approval code is set, and the operator deletes the code after the claim (§4) | `tests/workerd/auth.workerd.ts` › `the first administrator, through the approval code`. `tests/seam/auth.test.ts` › `administrator approval with no code configured`. `tests/unit/config.test.ts` › `configStore — ADMIN_APPROVAL_CODE is optional, and a set one is at least 32 characters` |
| A session left open on a lost or shared device | An administrator ends it from the user's page or the sessions page, `AUTH_ADMIN.md` §3 | `tests/workerd/central.workerd.ts`, its case on an ended session. forge: `/src/forge/src/auth/issuer/admin/fleet.test.ts` › `the sessions page`. The `admin` rows of [`GUARD_COVERAGE.md`](./GUARD_COVERAGE.md#4-admin-groups-under-admin) §4 |
| An invitation claimed by the wrong person | `AUTH_CENTRAL.md` §2b; this host's hourly purge, §6 | `tests/workerd/central.workerd.ts`, its case on an invited person. `tests/seam/worker.test.ts` › `scheduled`. forge: `/src/forge/src/auth/issuer/stores/invitations.test.ts` › `AuthClientGrantStore.claimInvitation` and `buildAuthInvitationRemoval` |
| An account deletion nobody answers for | `AUTH_ADMIN.md` §1 | `tests/workerd/central.workerd.ts`, its case on a deleted account. forge: `/src/forge/src/auth/issuer/stores/tombstones.test.ts` › `createAuthUserTombstoneStore — list` |

## 9. Browser set on fixed ports

**The browser set shall serve each Worker at a fixed port outside the canon's port slots.** `tests/browser/hosts.ts` owns both origins,
each on a `*.localhost` host of its own, as `TESTING.md` §6d sanctions for a run of several Workers. The fixed ports depart from that section
twice: its slots give the browser set 8788, and `apps-testing-ephemeral-port` gives a server the run starts an ephemeral port.

**Each half of the departure follows from a constraint the canon's ports cannot meet:**

| Choice | Constraint |
| --- | --- |
| A port fixed before the run | `enableLocalOrigins` takes each origin with an explicit port. The relying fixture's committed `env.test` names auth-forge's origin, port included, as its `AUTH_ISSUER`, so a port the OS picks at start cannot match it. `tests/browser/origin.browser.ts` fails the run when the two disagree. |
| A port outside the slots | `.forge/settings.json` is each developer's own and may put the tests profile on a slot, and `forge cf dev` refuses to start the dev and tests profiles on one port. `playwright.config.ts` therefore passes each Worker its own `--port`. |

## 10. Maintenance closes the back channel too

**While `MAINTENANCE_MODE` is set, only `GET /api/health` and the static assets shall answer.** Every other route answers `503`, the hourly purge is
skipped, and every `AuthBackChannel` method answers `unavailable`. An open route resolves no identity, so a signed-in cookie
reads no session. No work that starts after the switch reads or writes D1. Work already running finishes first.

**The cost is that relying apps close with this host.** A relying app answers `503` to a signed-in person once its cached session lapses, and keeps
its rows (`AUTH_CENTRAL.md` §6, §7). An open back channel would keep those people signed in, but could redeem a code or write a session halfway
through a migration.

`tests/seam/maintenance.test.ts` asserts each half. [`DEPLOYMENT.md`](./DEPLOYMENT.md#7-upgrading-behind-maintenance-mode) §7 holds the commands.
