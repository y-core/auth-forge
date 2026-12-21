---
title: Guard coverage map
description: "Which test covers each TESTING.md §5a guard row on each guard group of this Worker, and which rows no test covers."
---

# Guard coverage map

> Maps each guard row of `TESTING.md` §5a to the test case that covers it, for each guard group this Worker mounts. It names the case, and it
> marks a row that no test covers as a gap. It holds no rule of its own: the guards are forge's and `src/app/middleware.ts`'s, and the rate
> limit each group spends is ruled in [`AUTH_HOST.md`][ah-2] §2.
>
> Reader: a developer who changes a guard, a guard group or its tests, or who reviews that change, and needs to know which case proves the guard
> still holds.
>
> Defers to: `TESTING.md` §5a for the rows and the two directions each one needs, and `TESTING.md` §5b and §5c for what makes a case count;
> `AUTH_MOUNTING.md` §2 for which routes sit in which group; `AGENT_GUIDE.md` §8a for the normative words.

---

## 0. Quick Reference

- §1 Rows, cases and suites in this map: which rows apply here, how a case is named, and what "Forge", "gap" and "status only" mean
- §2 Sign-in group under `/auth`: sign-in, verification, enrollment and their ceremonies
- §3 Account group under `/account`: the signed-in user's pages and the passkey ceremony
- §4 Admin groups under `/admin`: user management, elevation, and the clients and grants pages
- §5 Issuer front channel: `/authorize` and the `/signout` pair
- §6 Administrator approval prompt: `/auth/approve`
- §7 Email-change confirmation group: forge's `account.emailChangeConfirm`, limited by this Worker's `AUTH_LIMITER`

---

## 1. Rows, cases and suites in this map

**These rows of `TESTING.md` §5a apply here: CSRF, origin, rate limit, input validation, content type and body size.** The
expected-client-hints row does not apply, because no guard in this Worker's chain or in forge's auth groups requires a client hint.

**A case is named as `describe` › `it`, with the exact titles in the spec file that each section names.** A title that holds `%s` or a
`$`-prefixed name is a parameterized case, and its table supplies one case per value.

**"Forge" marks a case in forge's own suite**, in forge's checkout at `/src/forge`. Forge owns the guard groups that `src/auth/app/auth.ts`
mounts, so its suite proves each guard against forge's own fixture mount. A forge case does not prove that this Worker wired the guard. Where a
row holds only a forge case, this repository has no case for it.

**"Gap" marks a direction of a guard that exists but that no test in either suite covers.**

**"Status only" marks a negative case that asserts the refusal status but no refusal body.** `TESTING.md` §5c does not count such a case,
so the direction it names stays a gap until a case asserts the body as well.

**Every group in §2 to §7 enforces the content-type row.** Forge puts the form `Content-Type` check on its auth form routes, the issuer's
sign-out, the issuer's admin pages and the approval prompt (`SECURITY_HARDENING.md` §6a). Forge's JSON ceremony endpoints check their own type
and answer `415`.

**Each rate-limit binding's fail-closed case is separate from the row.** `tests/seam/auth.test.ts` › `auth host rate limits` ›
`fails closed with 503 when %s is absent, at GET %s` covers an absent binding for every group in §2 to §7. That case proves `503`, not `429`.

## 2. Sign-in group under `/auth`

This repository's cases are in `tests/seam/auth.test.ts`. Forge's are in `/src/forge/src/auth/web/`.

| Row | Positive case | Negative case |
| --- | --- | --- |
| CSRF | `Turnstile on the sign-in form` › `passes a POST carrying a token solved for the sign-in action on this host, verifying it once and mailing the code` | `a sign-in or sign-up form left open in a second tab` › `still refuses a $label POST from before another tab signed in $refusal with 403, mailing nothing`, for no CSRF token and a token this host never minted. Forge: `mount.test.ts` › `the auth groups' refusal hooks, driven through the mount (FORGE_ERRORS.md §3e)` › `passes a CSRF-refused sign-in POST the documented hook declines to the chain's hook, else to forge's plain-text default` |
| Origin | The CSRF row's positive case, which posts from the site's own origin | `a sign-in or sign-up form left open in a second tab` › `still refuses a $label POST from before another tab signed in $refusal with 403, mailing nothing`, for a foreign `Origin` and `Sec-Fetch-Site: cross-site`. Forge: `mount.test.ts` › `the AUTH_MOUNTING.md §1 mount, compiled` › `refuses a cross-origin POST to the sign-in endpoint, and still serves the page to a cross-origin GET` |
| Rate limit | `auth host rate limits` › `keys the sign-in limit per route, so GET /auth/signup is served after ten sign-in POSTs` | `auth host rate limits` › `answers the 11th sign-in POST from one client with 429, while /authorize from that client is still served` |
| Input validation | The CSRF row's positive case, which submits a valid address and is answered `303` to `/auth/verify` | Forge: `actions.test.ts` › `createSigninActions` › `keeps the refused address in the field of the 422 re-render, so the visitor can correct it`. This repository covers the challenge field instead: `Turnstile on the sign-in form` › `refuses a POST with a valid CSRF token and origin but no Turnstile token with 422, never asking siteverify and mailing nothing`, and `refuses a POST whose token %s with 422, mailing nothing` |
| Content type | Ceremonies: forge `mount.test.ts` › `a second factor, driven through the mount` › `carries a new account that must enroll passkey from the page it asked for, through sign-up, verify and enrollment, back to that page`, which posts `application/json` to the finish endpoints of the enrollment and verification ceremonies and is answered `200` by each. Form routes: the CSRF row's positive case, which posts a urlencoded form | Ceremonies: forge `actions.test.ts` › `the ceremony endpoints cap what they read` › `answers 415 to a JSON-shaped body a cross-site form declared as text/plain`. Form routes: forge `mount.test.ts` › `the form Content-Type every auth html route requires, driven through the mount` › `answers 415 to a ${kind} body on every one, before origin or CSRF reads it` |
| Body size | The CSRF row's positive case, whose form body is under the cap | Forge: `mount.test.ts` › `the AUTH_MOUNTING.md §1 mount, compiled` › `answers sign-in under a 1 MiB policy by size: admitted to 100 KiB, the form's 413 past it, the policy's plain 413 past 1 MiB, starting no sign-in when refused` |

The `403` answers before the `429` in the rate-limit negative case are asserted by status only, with no refusal body, so they do not count as a CSRF negative case (`TESTING.md` §5c).

## 3. Account group under `/account`

This repository's cases are in `tests/seam/auth.test.ts`. Forge's are in `/src/forge/src/auth/web/`.

| Row | Positive case | Negative case |
| --- | --- | --- |
| CSRF | `passkey offer` › `begins a passkey registration bound to RP ID auth-forge.com, whatever origin the deployment is served on` | Ceremonies: forge `mount.test.ts` › `the auth groups' refusal hooks, driven through the mount (FORGE_ERRORS.md §3e)` › `answers a CSRF refusal on every JSON ceremony group with a 403 problem+json carrying no reason, though the auth groups were handed an HTML hook`. Form pages: forge `mount.test.ts` › `managing several passkeys from the account list, driven through the mount` › `refuses the second row's remove at 403 when it carries the first row's token or none, and keeps both` |
| Origin | Ceremonies: the CSRF row's positive case, which posts from the site's own origin. Form pages: `the account group's guards` › `shows freshly generated recovery codes for a same-origin POST /account/recovery-codes` | Ceremonies: `the account group's guards` › `refuses a passkey registration begin %s carrying a valid CSRF token with 403 problem+json`. Form pages: `the account group's guards` › `refuses a POST /account/recovery-codes %s carrying a valid CSRF token with 403, generating no codes` |
| Rate limit | The CSRF row's positive case, whose page `GET` and ceremony `POST` are both served under the account limit | Ceremonies: forge `mount.test.ts` › `the auth groups' refusal hooks, driven through the mount (FORGE_ERRORS.md §3e)` › `answers an over-limit 429 on every JSON ceremony group as problem+json carrying no reason, though the auth groups were handed an HTML hook`. Form pages: `the account group's guards` › `answers the 61st GET /account/factors from one signed-in client with 429` |
| Input validation | Forge: `mount.test.ts` › `managing several passkeys from the account list, driven through the mount` › `renames a passkey through the edit page's PATCH form, and the list shows the new name` | Forge: `actions.test.ts` › `createTotpManageActions` › `says a malformed code was the wrong shape, never that it did not match`, which asserts the field error but not the status. The challenge field: forge `mount.test.ts` › `the mount with Turnstile on the email-change form` › `refuses a signed-in, stepped-up visitor's request without a token at 422 before the flow, and reaches the flow with the form's own`, which asserts both |
| Content type | Ceremonies: forge `mount.test.ts` › `adding a passkey from the account pages, driven through the mount` › `lets a settled visitor with a fresh step-up follow the list's enroll link, finish the ceremony, and see the passkey listed`, which posts `application/json` to the ceremony's finish endpoint and is answered `200`. Form pages: `the account group's guards` › `shows freshly generated recovery codes for a same-origin POST /account/recovery-codes`, which posts a urlencoded form | Ceremonies: forge `actions.test.ts` › `the ceremony endpoints cap what they read` › `answers 415 to a JSON-shaped body a cross-site form declared as text/plain`, which posts to the sign-in enrollment's finish; the account finish reads its body through the same check. Form pages: forge `mount.test.ts` › `the form Content-Type every auth html route requires, driven through the mount` › `answers 415 to a ${kind} body on every one, before origin or CSRF reads it` |
| Body size | Ceremonies: the content-type row's positive case, whose body is under the ceremony cap. Form pages: the input-validation row's positive case, whose form body is under the cap | Ceremonies: forge `actions.test.ts` › `the ceremony endpoints cap what they read` › `answers 413 on a body whose Content-Length already says too much`, which posts to the sign-in enrollment's finish; the account finish reads its body through the same check. Form pages: forge `actions.test.ts` › `every auth action that reads a form holds it to 100 KiB, whatever an earlier parse admitted` › `answers a passkey rename at 413 over the cap, as the first parse and behind a 1 MiB one, acting on nothing` |

## 4. Admin groups under `/admin`

The groups are `admin` in `createAuthGuards` and the group `createAuthIssuerAdminGuards` builds. The first administrator's cases are in
`tests/workerd/auth.workerd.ts`, and the guard cases in `tests/seam/auth.test.ts`, under `the admin groups' guards`, where `$label` names
one write per group: the first-administrator claim, a user page's lock clearing and a new app's registration. Forge's are in
`/src/forge/src/auth/issuer/admin/`, except the `web/mount.test.ts` case, which is in `/src/forge/src/auth/web/`.

| Row | Positive case | Negative case |
| --- | --- | --- |
| CSRF | `the first administrator, through the approval code` › `elevates the first signed-in user who enters the approval code, who then reaches /admin/clients` | `refuses a $label carrying no CSRF token with 403, changing nothing` |
| Origin | The CSRF row's positive case, which posts from the site's own origin | `refuses a $label $sent carrying a valid CSRF token with 403, changing nothing` |
| Rate limit | The CSRF row's positive case, whose `GET` of `/admin/elevate` and of `/admin/clients` is served under the admin limit | `answers the 31st GET of the $label page from one client with 429` |
| Input validation | Forge: `clients.test.ts` › `the app page's writes` › `replaces both address lists and returns to the app's page` | Forge: `clients.test.ts` › `the app page's writes` › `refuses an address list at its field with 422, keeping what was typed and changing nothing` |
| Content type | `passes a $label padded to exactly the form cap`, which declares the form `Content-Type` | `admin`: forge `web/mount.test.ts` › `the form Content-Type every auth html route requires, driven through the mount` › `answers 415 to a ${kind} body on every one, before origin or CSRF reads it`. The issuer's admin pages: forge `guards.test.ts` › `the admin pages, mounted — the form Content-Type every write requires` › `answers 415 to %s on every write, before origin or CSRF reads it, changing nothing` |
| Body size | `passes a $label padded to exactly the form cap` | `refuses a $label one byte over the form cap with 413, changing nothing` |

## 5. Issuer front channel

This repository's cases are in `tests/seam/auth.test.ts`. Forge's are in `/src/forge/src/auth/issuer/front/`. `/authorize` answers `GET`
only, so the content-type and body-size rows apply to the `/signout` submission alone.

| Row | Positive case | Negative case |
| --- | --- | --- |
| CSRF | Forge: `signout.test.ts` › `/signout — the submission` › `deletes the parent session and lands on the exact registered post-logout URI` | `the issuer front channel's guards` › `refuses a POST /signout carrying no CSRF token with 403, keeping the session` |
| Origin | The CSRF row's positive case | `the issuer front channel's guards` › `refuses a POST /signout %s carrying a valid CSRF token with 403, keeping the session` |
| Rate limit | `auth host security headers` › `answers a signed-in GET /authorize with a code redirect carrying the exact CSP, frame denial and no-store` | `the issuer front channel's guards` › `answers the 61st signed-in GET /authorize from one client with 429`, and `answers the 61st GET /signout from one client with 429` |
| Input validation | `auth host security headers` › `answers a signed-in GET /authorize with a code redirect carrying the exact CSP, frame denial and no-store` | Forge: `authorize.test.ts` › `/authorize — refusals before the redirect_uri is trusted render here and redirect nowhere` › `refuses %s as malformed` |
| Content type | `the issuer front channel's guards` › `signs out on a POST /signout padded to exactly the form cap`, which declares the form `Content-Type` | Forge: `guards.test.ts` › `the sign-out submission, mounted — its Content-Type` › `answers 415 to %s before origin or CSRF reads it, keeping the session` |
| Body size | `the issuer front channel's guards` › `signs out on a POST /signout padded to exactly the form cap` | `the issuer front channel's guards` › `refuses a POST /signout one byte over the form cap with 413, keeping the session` |

## 6. Administrator approval prompt

This repository's cases are in `tests/seam/auth.test.ts`, under `administrator approval prompt`, unless a cell names another file. Forge's are
in `/src/forge/src/auth/web/approval.test.tsx`.

| Row | Positive case | Negative case |
| --- | --- | --- |
| CSRF | `redirects a POST carrying the configured code and a token solved for the approval action to next, verifying the token once` | `refuses a POST carrying the configured code but no CSRF token with 403, never asking siteverify` |
| Origin | The CSRF row's positive case | `refuses a cross-origin POST carrying the configured code with 403, never asking siteverify` |
| Rate limit | `serves GET /auth/approve with a form posting back to itself, carrying next` | `answers the 11th GET /auth/approve from one client with 429`. Forge covers `POST` as well: `registerApproval — under a chain group whose CSRF verification covers its path` › `refuses an over-limit POST 429 at the approval's limiter, through the chain's hook, never verifying` |
| Input validation | The CSRF row's positive case | Forge: `registerApproval — presenting the code` › `refuses an empty code as a bad submission before comparing it, with the answer a wrong one gets, stamping nothing`. This repository covers the challenge field instead: `refuses a POST carrying the configured code but no Turnstile token with 422, never asking siteverify` |
| Content type | The CSRF row's positive case, which posts a urlencoded form | Forge: `approval.test.tsx` › `registerApproval — the prompt page` › `answers 415 to %s, before origin or CSRF reads it` |
| Body size | The CSRF row's positive case, whose form body is under the cap | Forge: `registerApproval — presenting the code` › `answers a body over the auth form cap at 413 in the too-large copy, and stamps nothing` |

## 7. Email-change confirmation group

The group is forge's `account.emailChangeConfirm`, which carries no guard of `account`'s and keeps the origin check, the CSRF policy and a
limit (`AUTH_MOUNTING.md` §2), with the form `Content-Type` check of every html group (`SECURITY_HARDENING.md` §6a). This Worker's one
choice in it is the limit: `src/auth/app/auth.ts` keys it to `AUTH_LIMITER` ([`AUTH_HOST.md`][ah-2] §2). This repository's cases are in `tests/seam/auth.test.ts`. Forge's are in `/src/forge/src/auth/web/`.

| Row | Positive case | Negative case |
| --- | --- | --- |
| CSRF | Forge: `mount.test.ts` › `an address change and its confirmation links, driven through the mount over SQLite` › `refuses the answer posted from another origin or without its CSRF token, spending nothing, and admits it from this origin` | The positive case, which asserts the tokenless post's `403` and its body |
| Origin | The CSRF row's positive case | The CSRF row's positive case, which asserts the cross-origin post's `403` and its body |
| Rate limit | `auth host rate limits` › `keys the email-change link's limit per route, so its page is still served after ten sign-in POSTs` | `auth host rate limits` › `answers the 11th GET of the email-change link's page from one client with 429, on the sign-in limit rather than the account pages'` |
| Input validation | Forge: `actions.test.ts` › `createEmailChangeConfirmActions` › `answers a move link with the address the account now signs in with, and the way back to sign-in` | Forge: `actions.test.ts` › `createEmailChangeConfirmActions` › `refuses a body that is no token at the schema as unusable, spending nothing` |
| Content type | Forge: `mount.test.ts` › `the form Content-Type every auth html route requires, driven through the mount` › `lets a urlencoded body past to the tokenless CSRF refusal on every one, which sign-out answers with its recovery redirect` | Forge: `mount.test.ts` › `the form Content-Type every auth html route requires, driven through the mount` › `answers 415 to a ${kind} body on every one, before origin or CSRF reads it` |
| Body size | Forge: `actions.test.ts` › `every auth action that reads a form holds it to 100 KiB, whatever an earlier parse admitted` › `acts on an email-change link's confirmation padded to exactly the cap behind a 1 MiB parse` | Forge: `actions.test.ts` › `every auth action that reads a form holds it to 100 KiB, whatever an earlier parse admitted` › `answers an email-change link's confirmation at 413 over the cap, as the first parse and behind a 1 MiB one, acting on nothing` |

[ah-2]: ./AUTH_HOST.md#2-rate-limits-for-each-guard-group
