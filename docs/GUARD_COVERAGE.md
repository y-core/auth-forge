---
title: Guard coverage map
description: "Which suite covers each TESTING.md §5a guard row on each guard group and secret-guarded route of this Worker, and which rows no suite here covers."
defers:
  - node_modules/@y-core/forge/warden/canon/apps/TESTING.md
  - node_modules/@y-core/forge/docs/AUTH_MOUNTING.md
  - docs/AUTH_HOST.md
  - node_modules/@y-core/forge/warden/canon/shared/AGENT_GUIDE.md
---

# Guard coverage map

## 1. Rows, suites and markers in this map

**These rows of `TESTING.md` §5a apply here: CSRF, origin, rate limit, input validation, content type and body size.** The
expected-client-hints row does not apply, because no guard in this Worker's chain or in forge's auth groups requires a client hint.

**A cell names a suite: a spec file › its `describe`.** A name with no file is in the file its section states. The cases inside a suite are the
suite's to list. Where a file has no `describe`, the cell names the file and the subject of its case.

| Marker | Meaning |
| --- | --- |
| "forge:" | The suite is in forge's checkout, `/src/forge`. It proves the guard against forge's own fixture mount, not that this Worker wired the guard. A row holding only a forge suite has no case here. |
| "Gap" | The guard exists, and no suite in either repository covers that direction. |
| "Status only" | The negative case asserts the refusal status but no refusal body. `TESTING.md` §5c does not count it, so the direction stays a gap. |
| "Chromium only" | The only proof runs on that engine. |

**An absent binding's `503` is separate from the rate-limit row.** `tests/seam/auth.test.ts` › `auth host rate limits` covers it for every
group in §2 to §7.

## 2. Sign-in group under `/auth`

This repository's suites are in `tests/seam/auth.test.ts`, and forge's in `/src/forge/src/auth/web/`.

| Row | Positive case | Negative case |
| --- | --- | --- |
| CSRF | `Turnstile on the sign-in form` | `a sign-in or sign-up form left open in a second tab`. forge: `mount.test.ts` › `the auth groups' refusal hooks, driven through the mount (FORGE_ERRORS.md §3e)` |
| Origin | `Turnstile on the sign-in form` | `a sign-in or sign-up form left open in a second tab`. forge: `mount.test.ts` › `the AUTH_MOUNTING.md §1 mount, compiled` |
| Rate limit | `auth host rate limits` | `auth host rate limits` |
| Input validation | `Turnstile on the sign-in form` | The address field: forge: `actions.test.ts` › `createSigninActions`. The challenge field: `Turnstile on the sign-in form` |
| Content type, ceremonies | Enrollment: forge: `mount.test.ts` › `a second factor, driven through the mount`. Verification: `tests/browser/journey.browser.ts`, its case on enrolling a passkey and signing back in with it, Chromium only | forge: `actions.test.ts` › `the ceremony endpoints cap what they read` |
| Content type, form routes | `Turnstile on the sign-in form` | forge: `mount.test.ts` › `the form Content-Type every auth html route requires, driven through the mount` |
| Body size | `Turnstile on the sign-in form` | forge: `mount.test.ts` › `the AUTH_MOUNTING.md §1 mount, compiled` |

**The `403` answers that precede the `429` in `auth host rate limits` are status only**, so they are no CSRF negative case.

## 3. Account group under `/account`

This repository's suites are in `tests/seam/auth.test.ts`, and forge's in `/src/forge/src/auth/web/`.

| Row | Positive case | Negative case |
| --- | --- | --- |
| CSRF, ceremonies | `passkey offer` | forge: `mount.test.ts` › `the auth groups' refusal hooks, driven through the mount (FORGE_ERRORS.md §3e)` |
| CSRF, form pages | `the account group's guards` | forge: `mount.test.ts` › `managing several passkeys from the account list, driven through the mount` |
| Origin, ceremonies | `passkey offer` | `the account group's guards` |
| Origin, form pages | `the account group's guards` | `the account group's guards` |
| Rate limit, ceremonies | `passkey offer` | forge: `mount.test.ts` › `the auth groups' refusal hooks, driven through the mount (FORGE_ERRORS.md §3e)` |
| Rate limit, form pages | `passkey offer` | `the account group's guards` |
| Input validation | forge: `mount.test.ts` › `managing several passkeys from the account list, driven through the mount` | The code field, asserting the field error but not the status: forge: `actions.test.ts` › `createTotpManageActions`. The challenge field: forge: `mount.test.ts` › `the mount with Turnstile on the email-change form` |
| Content type, ceremonies | forge: `mount.test.ts` › `adding a passkey from the account pages, driven through the mount` | Through the sign-in enrollment's finish, which shares the account finish's check: forge: `actions.test.ts` › `the ceremony endpoints cap what they read` |
| Content type, form pages | `the account group's guards` | forge: `mount.test.ts` › `the form Content-Type every auth html route requires, driven through the mount` |
| Body size, ceremonies | forge: `mount.test.ts` › `adding a passkey from the account pages, driven through the mount` | Through the sign-in enrollment's finish, which shares the account finish's check: forge: `actions.test.ts` › `the ceremony endpoints cap what they read` |
| Body size, form pages | forge: `mount.test.ts` › `managing several passkeys from the account list, driven through the mount` | forge: `actions.test.ts` › `every auth action that reads a form holds it to 100 KiB, whatever an earlier parse admitted` |

## 4. Admin groups under `/admin`

The groups are `admin` in `createAuthGuards`, over the routes of `adminMap`, and the one `createAuthIssuerAdminGuards` builds, over those of
`issuerAdminMap`. `src/auth/app/routes.ts` builds both maps. Every row but the two on input validation is a guard that runs on its whole group, so a
case on one route stands for every route in it. Each write that reads a submitted field validates it itself, so those two rows name a suite for each
such write.

`the admin groups' guards` is in `tests/seam/auth.test.ts`. `the first administrator, through the approval code` is in
`tests/workerd/auth.workerd.ts`. Forge's suites are in `/src/forge/src/auth/`.

| Row | Positive case | Negative case |
| --- | --- | --- |
| CSRF | `the first administrator, through the approval code` | `the admin groups' guards` |
| Origin | `the first administrator, through the approval code` | `the admin groups' guards` |
| Rate limit | `the first administrator, through the approval code` | `the admin groups' guards` |
| Input validation, `admin` | forge: `web/actions.test.ts` › `createAdminUserActions`, `createAdminUserActions — ending an account's sessions` and `createAdminElevateActions` | forge: `web/actions.test.ts` › `createAdminUserActions — a page rendered before another administrator's change`, `createAdminUserActions — ending an account's sessions` and `createAdminElevateActions` |
| Input validation, issuer admin | forge: `issuer/admin/clients.test.ts` › `registering an app`, `the app page's writes` and `the roles an app knows`; `issuer/admin/grants.test.ts` › `granting access from an app's members page`, `the pending invitations` and `the access page's writes` | forge: `issuer/admin/clients.test.ts` › `registering an app`, `the app page's writes` and `the roles an app knows`; `issuer/admin/grants.test.ts` › `granting access from an app's members page`, `the pending invitations` and `the access page's writes`. Revoking access, by its schema alone: `issuer/admin/schemas.test.ts` › `the status, member, grant and revoke schemas` |
| Content type, `admin` | `the admin groups' guards` | forge: `web/mount.test.ts` › `the form Content-Type every auth html route requires, driven through the mount` |
| Content type, issuer admin | `the admin groups' guards` | forge: `issuer/admin/guards.test.ts` › `the admin pages, mounted — the form Content-Type every write requires` |
| Body size | `the admin groups' guards` | `the admin groups' guards` |

## 5. Issuer front channel

This repository's suites are in `tests/seam/auth.test.ts`, and forge's in `/src/forge/src/auth/issuer/front/`. `/authorize` answers `GET` only, so
the content-type and body-size rows apply to the `/signout` submission alone.

| Row | Positive case | Negative case |
| --- | --- | --- |
| CSRF | forge: `signout.test.ts` › `/signout — the submission` | `the issuer front channel's guards` |
| Origin | forge: `signout.test.ts` › `/signout — the submission` | `the issuer front channel's guards` |
| Rate limit | `auth host security headers` | `the issuer front channel's guards` |
| Input validation | `auth host security headers` | forge: `authorize.test.ts` › `/authorize — refusals before the redirect_uri is trusted render here and redirect nowhere` |
| Content type | `the issuer front channel's guards` | forge: `guards.test.ts` › `the sign-out submission, mounted — its Content-Type` |
| Body size | `the issuer front channel's guards` | `the issuer front channel's guards` |

## 6. Administrator approval prompt

`administrator approval prompt` is in `tests/seam/auth.test.ts`, and forge's suites in `/src/forge/src/auth/web/`.

| Row | Positive case | Negative case |
| --- | --- | --- |
| CSRF | `administrator approval prompt` | `administrator approval prompt` |
| Origin | `administrator approval prompt` | `administrator approval prompt` |
| Rate limit | `administrator approval prompt` | `GET`: `administrator approval prompt`. `POST`: forge: `approval.test.tsx` › `registerApproval — under a chain group whose CSRF verification covers its path` |
| Input validation | `administrator approval prompt` | The code field: forge: `approval.test.tsx` › `registerApproval — presenting the code`. The challenge field: `administrator approval prompt` |
| Content type | `administrator approval prompt` | forge: `approval.test.tsx` › `registerApproval — the prompt page` |
| Body size | `administrator approval prompt` | forge: `approval.test.tsx` › `registerApproval — presenting the code` |

## 7. Email-change confirmation group

The group is forge's `account.emailChangeConfirm`, which carries none of `account`'s guards (`AUTH_MOUNTING.md` §2). This Worker's one choice in it
is the limit ([`AUTH_HOST.md`](./AUTH_HOST.md#2-rate-limits-for-each-guard-group) §2). `auth host rate limits` is in `tests/seam/auth.test.ts`, and
forge's suites in `/src/forge/src/auth/web/`.

| Row | Positive case | Negative case |
| --- | --- | --- |
| CSRF | forge: `mount.test.ts` › `an address change and its confirmation links, driven through the mount over SQLite` | forge: `mount.test.ts` › `an address change and its confirmation links, driven through the mount over SQLite` |
| Origin | forge: `mount.test.ts` › `an address change and its confirmation links, driven through the mount over SQLite` | forge: `mount.test.ts` › `an address change and its confirmation links, driven through the mount over SQLite` |
| Rate limit | `auth host rate limits` | `auth host rate limits` |
| Input validation | forge: `actions.test.ts` › `createEmailChangeConfirmActions` | forge: `actions.test.ts` › `createEmailChangeConfirmActions` |
| Content type | forge: `mount.test.ts` › `the form Content-Type every auth html route requires, driven through the mount` | forge: `mount.test.ts` › `the form Content-Type every auth html route requires, driven through the mount` |
| Body size | forge: `actions.test.ts` › `every auth action that reads a form holds it to 100 KiB, whatever an earlier parse admitted` | forge: `actions.test.ts` › `every auth action that reads a form holds it to 100 KiB, whatever an earlier parse admitted` |

## 8. Routes guarded by a secret

Each of these routes answers `GET` only and is guarded by one shared secret, so the rows of §1 do not apply. The positive case presents the secret.

| Route | Positive case | Negative case |
| --- | --- | --- |
| `/api/health/deep`, by `HEALTH_SECRET` | `tests/seam/health.test.ts` › `GET /api/health/deep` | `tests/seam/health.test.ts` › `GET /api/health/deep` |
| `/__dev/mail` in the armed build, by `DEV_MAILBOX_TOKEN` | `tests/workerd/relax.dev.workerd.ts` › `GET /__dev/mail in the armed build` | No token: `tests/workerd/relax.dev.workerd.ts` › `GET /__dev/mail in the armed build`. A wrong token: forge: `/src/forge/src/services/mail/dev/mailbox.test.ts` › `registerDevMailboxWith — the bearer token` |
| `/__dev/mail` in the strict build, which mounts no such route | None: no request is admitted | `tests/seam/worker.test.ts` › `GET /__dev/mail on the strict wiring` |
