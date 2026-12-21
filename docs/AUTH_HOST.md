---
title: Auth host rulings
description: "The local rulings: session storage, rate limits, the CSP form-action posture, the first admin, logging, the scheduled purge, the RP ID, the security checklist and the browser set's ports."
---

# Auth host rulings

> Owns the choices this Worker makes where forge leaves the choice to the auth host: where session data lives (§1), the rate limit on each guard
> group (§2), the `form-action` posture (§3), how the first administrator is created (§4), what the notifier and the mail transports may log
> and who may read a sent message (§5), the scheduled purge (§6) and the hostname that passkeys bind to (§7). What each flow does is forge's,
> and this document restates none of it: §8 maps each threat to this host to its evidence, and cites each forge control rather than restating it.
> §9 records where the browser set departs from the canon's port slots, and §10 each local workaround (`FORGE_CONSUMPTION.md` §3b).
>
> Reader: an administrator who runs auth-forge, or a developer of a relying app who integrates with it, and who needs to know what this host chose and
> why; or a reviewer who checks that each threat to this host has a control and the evidence that it holds; or a developer who runs or changes
> the browser set and needs to know why its ports are fixed.
>
> Defers to: `AUTH_CENTRAL.md` for central mode; `AUTH_MOUNTING.md` §1, §2 and §9 for the mount and its guard groups; `AUTH_FLOWS.md` §7 and §8
> for sessions and limits; `BOUNDARIES.md` §4a and §5 for logging and the fail-closed posture; `AGENT_GUIDE.md` §8a for the normative words.

---

## 0. Quick Reference

- §1 Session data lives in the signed cookie: why there is no KV session store, and what the cookie costs
- §2 Rate limits for each guard group: which limiter covers which routes, and why an absent one refuses
- §3 CSP `form-action` adds each client per request: the host keeps `'self'` with no static list of app origins, wires `journey` so forge adds the
  client's origin, and an app on `createAuthRelying` signs out globally by default
- §4 First administrator through the approval code: how the first admin is claimed, why the operator deletes the code after the claim, and
  when the claim opens under `forge cf dev`
- §5 Logging excludes addresses, codes and secrets: the notifier and the mail transports are held to the same rule as every other log, bar the
  armed dev build's mail log, and the armed build's token-gated `/__dev/mail` route is the only other reader of a message's code
- §6 Hourly purge of expired auth rows: the cadence, the purges it calls, where forge lists what each removes, and what it leaves
- §7 Hostname and passkey RP ID: `auth-forge.com` is the production host and RP ID, its origin is the issuer's `iss`, every build offers passkeys,
  and the Worker stays unroutable until opened
- §8 Security checklist of threats and evidence: each threat to this host, the control that answers it, and the test or ruling that proves it
- §9 Browser set on fixed ports: why the browser set serves each Worker at a fixed port outside the slots of `TESTING.md` §6d
- §10 Local workarounds for forge gaps: each gap in forge this repository covers locally, and when its workaround is deleted

---

## 1. Session data lives in the signed cookie

**The auth host shall mount forge's visitor session with cookie storage, and shall bind no KV namespace for session data.** The cookie carries the
visitor's own state and, once they sign in, the token that names their `auth_sessions` row. The signed-in session is that D1 row, whatever the
storage (`AUTH_MOUNTING.md` §1).

**Cookie storage adds no store that a revocation must reach.** Forge revokes a session by deleting its row (`AUTH_FLOWS.md` §7), so a KV store
would hold only visitor state. Forge reserves KV storage for visitor state too large for a cookie (`AUTH_MOUNTING.md` §1). This Worker holds no
such state, binds no KV namespace at all, and logs to the console channel only.

**The cost is that the address a visitor typed is readable in their cookie until sign-in completes.** The cookie is signed and `httpOnly`, but not
encrypted (`AUTH_MOUNTING.md` §1). That is one reason no log may capture the `Cookie` header (§5).

**The largest cookie this host writes is 669 bytes, so cookie storage stands.** A browser keeps 4096 bytes of one `Set-Cookie`, and forge
throws where it builds a larger one (`SECURITY_HARDENING.md` §9a). The return-to never enters the cookie. Forge carries it from hop to hop in
the `next` query parameter (the forge auth README, "Guarding a route you wrote yourself"). Of what forge keeps in the session, only the
pending address varies with the visitor's input, and forge's sign-in schema caps it at 254 characters.

Measured on forge 0.8.6 with the longest input that reaches the host. The address had 254 characters. The `/authorize` URL filled every
parameter forge caps, with a 2048-character `redirect_uri` and a 512-character `state`. Forge caps neither `next` nor a parameter `/authorize`
ignores, so an ignored parameter padded the longest URL the journey sends to 16,384 bytes, Cloudflare's URL limit. Each response sets at most
one cookie, so the largest header is also the largest sum per response:

| Stage | Largest `Set-Cookie` |
| --- | --- |
| Anonymous visit to the sign-in page | 213 bytes |
| Sign-in submitted, emailed code pending | 669 bytes |
| Emailed code accepted, enrollment owed | 385 bytes |
| Enrollment begun and confirmed | none written |
| Step-up with the new authenticator app | 385 bytes |
| Recovery codes generated and confirmed | none written |
| Signed-in `/authorize`, answered with a code | none written |

**The seam test that keeps every `Set-Cookie` under 4 KB holds this ruling.** It drives that journey in `tests/seam/auth.test.ts`. If a forge
release makes the cookie outgrow the limit, the test fails. Session data then moves to KV storage, and that change re-keys every live session
(`AUTH_MOUNTING.md` §1).

## 2. Rate limits for each guard group

**The auth host shall limit each guard group through the Workers rate-limit binding that this table assigns to it.** Each binding's limit and
period are set in `wrangler.jsonc`'s `ratelimits`, and this document repeats neither.

| Binding | Groups | Routes |
| --- | --- | --- |
| `AUTH_LIMITER` | `auth` in `createAuthGuards`, inherited by `auth.verify`, `auth.verify.ceremony`, `auth.enroll` and `auth.enroll.ceremony`; `account.emailChangeConfirm`, keyed in the same `rateLimit` table | Sign-in, sign-up, sign-out, verification, enrollment and unlock, under `registerAuth`, and the email-change confirmation under `registerAccount` |
| `FRONT_LIMITER` | `account` in `createAuthGuards`, inherited by `account.passkeyCeremony` but not by `account.emailChangeConfirm`; the front channel, in `createAuthIssuerGuards` | The account pages under `registerAccount`, and `/authorize` and the `/signout` pair under `registerAuthIssuer` |
| `ADMIN_LIMITER` | `admin` in `createAuthGuards`, inherited by `admin.users` and `admin.elevate`; `createAuthIssuerAdminGuards` | User management and elevation under `registerAdmin`, and the clients and grants pages under `registerAuthIssuerAdmin` |

**When the approval prompt is mounted, it shall spend `AUTH_LIMITER`.** The prompt takes a guessable code, as the sign-in forms do.

**The email-change confirmation shall spend `AUTH_LIMITER`.** Its link carries a token a caller could grind, and its approving `POST` sends mail, as
the sign-in forms do. Forge's `account.emailChangeConfirm` group would otherwise inherit `account`'s `FRONT_LIMITER` (`AUTH_MOUNTING.md` §2), so
`src/auth/app/auth.ts` keys the group to `authLimit`. The confirmation is served under forge's account routes only, so an email-change link that
names any other path answers `404`, and its holder requests the change again.

**A limit counts per client IP and per route, not per group.** Every policy, for a keyed group and an issuer group alike, carries forge's
`deriveRouteKeySuffix`, so each route pattern spends a budget of its own. A group with no policy inherits its nearest keyed ancestor's, keyed
the same way (`AUTH_MOUNTING.md` §1). The policies live in `src/app/config.ts`. The group table that decides which routes sit under `auth`,
`account` and `admin` is forge's `AUTH_ROUTE_GROUPS` (`AUTH_MOUNTING.md` §2).

**`AUTH_LIMITER` is set the tightest because each request can send mail and spend an account's guesses.** A guess budget bounds the guesses
against one account and says nothing about a caller who asks across many (`AUTH_FLOWS.md` §8). `FRONT_LIMITER` is set the loosest because
every relying app sends its visitors to the front channel, for each sign-in and each step-up. The binding counts approximately and per Cloudflare
location, so each limit brakes a hostile rate and is not a quota (`SECURITY_HARDENING.md` §4c).

**`account` spends `FRONT_LIMITER` because a signed-in visitor moves between account pages freely.** The tighter budget would buy nothing
there: every mutation on those pages already demands a fresh step-up.

**An absent or failing limiter refuses the request with `503`** (`WORKERS_PLATFORM.md` §3b, `SECURITY_HARDENING.md` §4b). The auth host records
no fail-open exception for any limiter (`BOUNDARIES.md` §5d). Each limiter binding is declared to the middleware chain as optional, in
`src/app/middleware.ts`. An absent binding therefore reaches its limiter, which answers `503` on the routes it covers, rather than failing the
chain's binding check on every request.

## 3. CSP `form-action` adds each client per request

**The auth host serves forge's default `form-action 'self'`, sets no static list of relying-app origins, and sets no hand-written header.** A relying
app's origin is known only per request, once forge has matched the request to a registered client or post-logout URI. A static list of every relying
app's origin would widen every page for nothing. Forge adds the matched origin to the page that submits the form (`SECURITY_HARDENING.md` §2h).

**The host sets `journey` to `createAuthIssuerJourney` in `src/auth/app/auth.ts`, over the routes and stores `registerAuthIssuer` is given.**
That option lets forge add the journey client's origin and name the app on the auth pages. Which pages add which origin, and when they add
none, is forge's (`AUTH_CENTRAL.md` §2c, §10).

**An app mounted with `createAuthRelying` signs out globally by default, ending at this host's `/signout`** (`AUTH_CENTRAL.md` §5).

**This host's verify submits through htmx, so a run with script on never proves the no-script chain** (`AUTH_CENTRAL.md` §10).

## 4. First administrator through the approval code

**The auth host shall claim its first administrator through forge's approval, with the `ADMIN_APPROVAL_CODE` secret as the approval's code.** The
claim succeeds only while no administrator exists, and the count is read again at the write (`AUTH_FLOWS.md` §6). The code is a secret,
held to `SECURITY_HARDENING.md` §8.

**An unset or empty secret closes the claim.** Forge then answers both elevation routes as it does with no approval at all: an anonymous visitor
goes to sign-in, and a signed-in one gets `404` (`AUTH_MOUNTING.md` §3).

**The operator shall delete `ADMIN_APPROVAL_CODE` from the deployed Worker once the first administrator has claimed the role.** From then on,
only an administrator grants the role. While any administrator exists, forge refuses the claim whatever code is presented. The code opens the
claim again only once no administrator exists, and then anyone who holds it can claim the role.

**The operator shall delete it with `forge cf secret delete ADMIN_APPROVAL_CODE --remote`, from the host.** Forge deletes it because
`src/app/secrets.ts` declares it optional; it refuses a required secret, and it refuses inside a workspace. After the delete,
`forge cf secret status --remote` reports the secret as `optional absent`, which is settled, not missing: it adds no step before a deploy, and
`--check` passes.

**The operator shall not delete it through `wrangler`.** Every operation on a declared secret goes through forge's secret tooling.

**To recover from the loss of every administrator, the operator shall set the code again with
`forge cf secret set ADMIN_APPROVAL_CODE --remote`.** The claim re-opens only while no administrator exists.

**The operator shall delete the code again, with `forge cf secret delete ADMIN_APPROVAL_CODE --remote`, once the new administrator has
claimed the role.**

**Under `forge cf dev` without `--tests`, the claim opens only when `.forge/secrets/provided.json` sets `ADMIN_APPROVAL_CODE`.** With no
value there, forge answers `/admin/elevate` with `404` to a signed-in user. How the dev run binds the value is forge's (the forge cf README,
"Running the app locally"). **Under `forge cf dev --tests`, the committed fixture in `src/app/secrets.fixtures.ts` sets it, so the claim is
open** (the forge cf README, "Serving the committed fixtures").

## 5. Logging excludes addresses, codes and secrets

**`BOUNDARIES.md` §4a binds every log this Worker writes, the notifier's and the mail transports' included.** A message to an account holder
carries the address, and may carry an emailed code or a single-use link. The notifier and the transports are the code that holds all three at
once, so they are where a leak would start.

**The one exception is forge's logging mail transport, in the armed development build only.** It is `createLoggingMailTransport` from
`@y-core/forge/services/mail/dev`, and `src/app/relax.dev.ts` is its only importer. That subpath resolves only under the `forge-dev` and `bun`
conditions, so a production bundle holds no module that could write the message (`APP_ARCHITECTURE.md` §1c). In an armed build nothing
delivers mail, so the transport's `mail.deliver` record is the delivery: it carries the recipients, the subject and the text, code and link
included. Unarmed, `#app/relax` answers with the strict wiring, and the transport itself writes only the recipient count and the message size.
The record logs under the prefix `auth`, because `src/auth/app/auth.ts` gives the transport and the notifier one logger.

**The dev mailbox is the only other reader of a message's code, and it is a route, not a log.** In the armed build, `src/app/relax.dev.ts`
wraps the logging transport in forge's dev mailbox and maps its `GET /__dev/mail` route. A relying app's browser suite then reads a sign-in code
over HTTP instead of scraping the log. Its bearer token is the `DEV_MAILBOX_TOKEN` secret. The strict wiring maps no route, so a production
build answers `404`. What the route answers, and the conditions it holds under, are forge's (the forge mail dev README, "The dev mailbox").

**Under `forge cf dev` without `--tests`, the mailbox opens only when `.forge/secrets/provided.json` sets `DEV_MAILBOX_TOKEN`.** With no
value there, the route answers `404` to every request. **Under `forge cf dev --tests`, the committed fixture in `src/app/secrets.fixtures.ts`
sets it, so the mailbox is open**, and the browser set reads it with that value (the forge cf README, "Serving the committed fixtures").

**No other code shall log a message's address, code or link.** `src/auth/app/auth.ts` wraps the transport in forge's `createMailAuthNotifier`,
and strict builds send through `createMailChannelsTransport`, wired in `src/app/relax.strict.ts`. Both log a failure only, never the content.
The notifier writes `auth.notify.failed` with the message kind and the failure class. The MailChannels transport writes `mail.send.failed` with
the provider, the failure class, the HTTP status, the error code and, when the send threw, the thrown error's name. A successful send writes no
record.

**No log shall capture a request's `Cookie` header.** Under cookie storage it carries the session token and the address a visitor typed (§1,
`AUTH_MOUNTING.md` §1).

## 6. Hourly purge of expired auth rows

**The auth host shall run its scheduled handler hourly, calling `purgeAuthEphemera`, `purgeStaleTotpSecrets` and `purgeAuthClientEvents`.** The
cron trigger is set in `wrangler.jsonc`. A failure throws, so the run reads as failed (`BOUNDARIES.md` §5c).

**The purge is housekeeping, so an hourly cadence is enough.** Every read checks a row's expiry against the clock, so an expired row is inert long
before the purge reclaims its space. Each run deletes a bounded number of rows, and a backlog clears over several runs (`AUTH_FLOWS.md` §7). What
each run deletes is forge's: the TSDoc of `purgeAuthEphemera` and `purgeStaleTotpSecrets`, both exported from `@y-core/forge/auth`, owns the
list. The client-event purge is a call of its own because the issuer's tables sit outside `purgeAuthEphemera`, and how long it keeps a row is
forge's default (`AUTH_CENTRAL.md` §11).

**The authenticator-app purge shall use an idle period of 90 days.** The value is `TOTP_SECRET_IDLE_MS` in `src/app/config.ts`; which
secrets it drops is forge's, in the TSDoc of `purgeStaleTotpSecrets`. The purge is allowed only because the authenticator app is mandatory (§7),
so an owner whose secret is dropped is sent to re-enroll.

**A client session needs no purge of its own.** It references its parent session row with `ON DELETE CASCADE`, so the purge of the parent deletes
it.

**An expired emailed code is not purged.** Its row stays until the account is next sent a code, which deletes it.

## 7. Hostname and passkey RP ID

**The production hostname is `auth-forge.com`: the origin is `https://auth-forge.com`, and the passkey RP ID is `auth-forge.com`.**
`SITE_ORIGIN` in `src/app/config.ts` is that origin.

**The issuer sends that configured origin as `iss`, never the request's.** `registerAuthIssuer` takes it as `publicOrigin` from the validated
site config, so behind a proxy or a custom route a relying app still sees the issuer it states (`AUTH_CENTRAL.md` §2).

**The strict wiring of `#app/relax` pins the RP ID, so no environment value moves it.** Only the armed development build relaxes it, to the
hostname of the origin that `forge cf dev` serves, so the devbox origin keeps working. A passkey registered there never reaches production.

**Every build offers the passkey at `optional`, beside the mandatory authenticator app**, with the recovery codes forge sets beside both
(`AUTH_FLOWS.md` §9c). The offer set is fixed for each build.

**The RP ID shall not change once a passkey exists**, because a change leaves every registered passkey unusable (`AUTH_CENTRAL.md` §9).

**No other host under `auth-forge.com` shall serve pages.** The RP ID is the apex, so it admits ceremonies from every subdomain
(`AUTH_CENTRAL.md` §9).

**The Worker stays unroutable until it is opened on that hostname.** `wrangler.jsonc` declares no route and no `workers.dev` subdomain.

Both settled paths name the account factors page, `paths.account.factors()`, which every build serves (`AUTH_MOUNTING.md` §1).
`defineAccountRoutes` defines no account root.

## 8. Security checklist of threats and evidence

**Each threat to this host has one row, which cites the ruling that owns its control and the evidence that the control holds.** The evidence is a
test case or a numbered ruling. A case is named, and "Forge" marks one in forge's checkout, as [`GUARD_COVERAGE.md`][gc-1] §1 sets out. A forge
case names its file by its full path in that checkout, and a case outside any `describe` is named by its file and title alone. Which case covers
each guard on each route is [`GUARD_COVERAGE.md`][gc]'s, so this table names threats, not guards.

| Threat | Control | Evidence |
| --- | --- | --- |
| Open redirect | Forge `AUTH_CENTRAL.md` §2 for the `redirect_uri` and the post-logout URI; forge `AUTH_FLOWS.md` §2c for the same-origin `?next=` return-to | Forge: `/src/forge/src/auth/issuer/front/authorize.test.ts` › `/authorize — refusals before the redirect_uri is trusted render here and redirect nowhere` › `refuses %s without redirecting to it or echoing it`. `tests/seam/auth.test.ts` › `auth host security headers` › `refuses GET /signout naming a post-logout URI the client has not registered with 400, keeping form-action 'self'`. Forge: `/src/forge/src/auth/web/options.test.ts` › `authReturnPath` › `refuses an off-origin return-to and lands on the settled page instead` |
| Code interception or replay | Forge `AUTH_CENTRAL.md` §2 | Forge: `/src/forge/src/auth/issuer/front/authorize.test.ts` › `/authorize — refusals before the redirect_uri is trusted render here and redirect nowhere` › `refuses %s as malformed`, whose table holds the plain method. Forge: `/src/forge/src/auth/issuer/binding/endpoints.test.ts` › `token` › `refuses %s with invalid_grant and burns the code`, whose table holds a wrong verifier. Forge: `/src/forge/tests/workerd/auth-issuer-stores.workerd.ts` › `codes` › `a code redeemed twice answers its grant the first time and nothing the second` |
| Client-secret leakage | Forge `AUTH_CENTRAL.md` §3 | `tests/seam/worker.test.ts` › `AuthBackChannel` › `declares no fetch, so nothing reaches it over HTTP`. Forge: `/src/forge/src/auth/clients/secret.test.ts` › `hashClientSecret` › `is the 32-byte SHA-256 the clients table stores`. Forge: `/src/forge/tests/workerd/auth-back-channel.workerd.ts` › `client authentication` › `refuses a wrong secret with invalid_client and admits the previous one after a rotation` |
| `/signout` CSRF | Forge `AUTH_MOUNTING.md` §1 (the `csrf` policy covers the whole mount, and a CSRF-refused sign-out lands on its confirm page); the guards on `/signout` are mapped in [`GUARD_COVERAGE.md`][gc-5] §5 | Forge: `/src/forge/src/auth/issuer/front/signout.test.ts` › `/signout — the confirm page` › `posts back to the sign-out path with a token, carrying the app's query`. `tests/seam/auth.test.ts` › `the issuer front channel's guards` › `refuses a POST /signout carrying no CSRF token with 403, keeping the session`, and `refuses a POST /signout %s carrying a valid CSRF token with 403, keeping the session` |
| Clickjacking | Forge `AUTH_CENTRAL.md` §2a | `tests/seam/auth.test.ts` › `auth host security headers` › `serves GET /auth/signin with the exact CSP, frame denial and no-store`, and `answers a signed-in GET /authorize with a code redirect carrying the exact CSP, frame denial and no-store` |
| Account enumeration | Forge `AUTH_FLOWS.md` §2b | Forge: `/src/forge/src/auth/flows/signin.test.ts` › `createSigninFlow — anti-enumeration on request` › `answers a registered address and an unknown one with the identical value`. Forge: `/src/forge/src/auth/flows/signin.test.ts` › `createSigninFlow — anti-enumeration on complete` › `answers a throttled known address exactly as it answers an unknown one`. Forge: `/src/forge/src/auth/flows/decoy.test.ts` › `the decoy against the SQL store` › `issues the SQL a real challenge issues, statement for statement` |
| OTP-email DoS | `AUTH_LIMITER` on each sign-in route (§2); a Turnstile token on every form that mails a code, forge `AUTH_MOUNTING.md` §8; the account's issue cooldown, forge `AUTH_FLOWS.md` §1; forge `AUTH_FLOWS.md` §8 | `tests/seam/auth.test.ts` › `auth host rate limits` › `answers the 11th sign-in POST from one client with 429, while /authorize from that client is still served`. `tests/seam/auth.test.ts` › `Turnstile on the sign-in form` › `refuses a POST with a valid CSRF token and origin but no Turnstile token with 422, never asking siteverify and mailing nothing`. Forge: `/src/forge/src/auth/factors/email-otp.test.ts` › `createEmailOtpFactor — issuing` › `spaces issues by the cooldown and lets the next one through the moment it lapses`, and `sends one mail between parallel requests for one identity, not one each` |
| Cross-app confusion | Forge `AUTH_CENTRAL.md` §2, §4 | Forge: `/src/forge/src/auth/issuer/binding/endpoints.test.ts` › `token` › `refuses a code issued to another client, spending it`. Forge: `/src/forge/tests/workerd/auth-central.workerd.ts` › `a session one app holds never resolves at another app, though the user holds a grant for both` |
| Grant or cache lag | Forge `AUTH_CENTRAL.md` §6 | The ruling, `AUTH_CENTRAL.md` §6. Forge: `/src/forge/src/auth/relying/services.test.ts` › `createAuthRelyingServices — construction` › `accepts a cacheMs of 30 000 and refuses one above it`. Forge: `/src/forge/tests/workerd/auth-central.workerd.ts` › `a revoked grant refuses the app's very next request` |
| Deletion-feed cron gap | Forge `AUTH_CENTRAL.md` §7; this host's hourly purge, §6 | Forge: `/src/forge/tests/workerd/auth-central.workerd.ts` › `a cursor below a purged tombstone fails the pull at gap, and resumes at oldest - 1 once the app has reconciled`. Forge: `/src/forge/tests/workerd/auth-ephemera.workerd.ts` › `the tombstone sweep` › `keeps the newest when every tombstone is past 90 days, so the next deletion's seq is above every seq issued` |
| Admin takeover | The first-administrator claim opens only while no administrator exists and the approval code is set, and the operator deletes the code after the claim (§4) | `tests/workerd/auth.workerd.ts` › `the first administrator, through the approval code` › `refuses a second claim with 409 once an administrator exists`, and `refuses a second user's wrong approval code`. `tests/seam/auth.test.ts` › `administrator approval with no code configured` › `answers a signed-in, enrolled and stepped-up GET /admin/elevate with 404 when the code is %s`. `tests/unit/config.test.ts` › `configStore — ADMIN_APPROVAL_CODE is optional, and a set one is at least 32 characters` › `refuses a 31-character code, naming the binding and the failed length check but never the value` |

## 9. Browser set on fixed ports

**The browser set shall serve each Worker at a fixed port outside the canon's port slots.** `tests/browser/hosts.ts` owns both origins,
each on a `*.localhost` host of its own, as `TESTING.md` §6d sanctions for a run of several Workers. The fixed ports depart from that section
twice: its slots give the browser set 8788, and `apps-testing-ephemeral-port` gives a server the run starts an ephemeral port.

**Each half of the departure follows from a constraint the canon's ports cannot meet:**

| Choice | Constraint |
| --- | --- |
| A port fixed before the run | `enableLocalOrigins` takes each origin with an explicit port. The relying fixture's committed `env.test` names auth-forge's origin, port included, as its `AUTH_ISSUER`, so a port the OS picks at start cannot match it. `tests/browser/origin.browser.ts` › `the relying fixture on its local origin sends a sign-in to auth-forge's origin as the seeded client, so it serves its env.test vars` fails the run when the two disagree. |
| A port outside the slots | `.forge/settings.json` is each developer's own and may serve the dev profile on a slot, and `forge cf dev` refuses to start the dev and tests profiles on one port. `playwright.config.ts` therefore passes each Worker its own `--port`. |

## 10. Local workarounds for forge gaps

**This repository holds no local workaround for a forge gap.** A new one is added here as a row naming the workaround, the gap in forge it
covers and when it is deleted (`FORGE_CONSUMPTION.md` §3b).

[gc]: ./GUARD_COVERAGE.md
[gc-1]: ./GUARD_COVERAGE.md#1-rows-cases-and-suites-in-this-map
[gc-5]: ./GUARD_COVERAGE.md#5-issuer-front-channel
