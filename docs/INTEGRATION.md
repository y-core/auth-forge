---
title: Integrating a fleet app
description: "The auth-forge-specific values a fleet app delegates sign-in with: its service and issuer per environment, its registration, grants and the side-by-side run."
---

# Integrating a fleet app

> Owns the values a fleet app binds and names to sign its visitors in here, for each of its environments (§1), where it registers as a client
> (§2) and is granted access (§3), the commands, order and ports both Workers run on side by side (§4), and the cases that prove what a
> withdrawn client or grant answers (§6). §5 points to the dev mailbox, which [`AUTH_HOST.md`][ah-5] §5 owns. The kit, the `forge auth` verbs
> and this host's rulings are owned elsewhere, and this document restates none of them. Starter, at `/src/starter`, is the worked example of
> the `env.dev` and `env.test` values: its `wrangler.jsonc` and its `tests/integration/auth/README.md`.
>
> Reader: a developer of a fleet app who delegates sign-in to auth-forge and needs the values to bind and the place to register.
>
> Defers to: the forge relying README, `node_modules/@y-core/forge/src/auth/relying/README.md`, for the kit; `AUTH_MOUNTING.md` §9 for the
> mount, registration and the local run; the forge auth README, `node_modules/@y-core/forge/src/tooling/auth/README.md`, for the `forge auth`
> verbs; `AUTH_CENTRAL.md` §2b and §6 for access policies and failing closed; [`AUTH_HOST.md`][ah-4] §4, [`AUTH_HOST.md`][ah-5] §5,
> [`AUTH_HOST.md`][ah-7] §7 and [`AUTH_HOST.md`][ah-9] §9 for this host's rulings; `AGENT_GUIDE.md` §8a for the normative words.

---

## 0. Quick Reference

- §1 Service and issuer for each environment: what a relying app's `AUTH` binding and `AUTH_ISSUER` name in production, `env.dev` and
  `env.test`
- §2 Registering an app as a client: where `forge auth client add` runs, and where its flags are set out
- §3 Granting access through the admin pages: the page where an administrator grants access, and the page where a grant changes
- §4 Running both Workers side by side: which Worker starts first, the command that serves each auth-forge profile, and the ports a test run
  shares
- §5 Reading mailed codes from the dev mailbox: the ruling that owns the mailbox
- §6 What a disabled client or revoked grant answers: the status the app's next request gets, and the case that proves each

---

## 1. Service and issuer for each environment

**A relying app binds `AUTH` to the `AuthBackChannel` entrypoint of the auth-forge Worker its environment is served beside, and names that
Worker's origin as `AUTH_ISSUER`.** `wrangler.jsonc` owns each Worker name, and `src/worker.ts` owns the entrypoint's export name. How the binding
is declared and typed is `AUTH_MOUNTING.md` §9b and §9d.

| Relying app's environment | `service` | `entrypoint` | `AUTH_ISSUER` |
| --- | --- | --- | --- |
| Top level, deployed | `auth-forge` | `AuthBackChannel` | `https://auth-forge.com` ([`AUTH_HOST.md`][ah-7] §7) |
| `env.dev` | `auth-forge-dev` | `AuthBackChannel` | The `--origin` that §4's dev command passes |
| `env.test` | `auth-forge-test` | `AuthBackChannel` | `https://auth.localhost:8790`, the origin §4's test command serves |

**`AUTH_ISSUER` is the origin auth-forge sends as `iss`** ([`AUTH_HOST.md`][ah-7] §7). A workerd spec of the app's own sets it as
`AUTH_MOUNTING.md` §9d shows.

## 2. Registering an app as a client

**Register the app with `forge auth client add`, run from `/src/auth-forge`.** The flags for each environment, the URIs and the access policy
are the forge auth README's, and the values to configure are `AUTH_MOUNTING.md` §9c's. `tests/browser/global.setup.ts` registers the relying
fixture for a test run.

## 3. Granting access through the admin pages

**An administrator grants a user access on the client's members page, `/admin/clients/<client id>/members`, which the client's page under
`/admin/clients` links to.** The administrator changes or revokes that grant on the user's grants page, `/admin/users/<user id>/grants`. Who an
`invite` client admits is `AUTH_CENTRAL.md` §2b, and how the first administrator is claimed is [`AUTH_HOST.md`][ah-4] §4.

## 4. Running both Workers side by side

**Start auth-forge first, from `/src/auth-forge`, then the app** (`AUTH_MOUNTING.md` §9d). Each command below builds the assets first, because
the `dev` script runs `build:assets` before `forge cf dev`. Without `--port` and `--origin`, `forge cf dev` serves the profile's default origin,
or the one the uncommitted `.forge/settings.json` names.

**Serve auth-forge's dev profile with `bun run dev -- --port <port> --origin https://auth.localhost:<port>`.** That origin is the issuer of the
app's `env.dev`. Starter's committed `env.dev` names one.

**Serve auth-forge's tests profile with `bun run dev -- --tests --port 8790 --origin https://auth.localhost:8790`.** That origin is the issuer of
the app's `env.test`.

**If auth-forge's own browser set is running, an app's test run cannot serve beside it.** That set serves auth-forge on port 8790 and the relying
fixture on port 8791 (`tests/browser/hosts.ts`, [`AUTH_HOST.md`][ah-9] §9), and an app's test run serves auth-forge on 8790. Stop one run before
you start the other.

## 5. Reading mailed codes from the dev mailbox

**A run reads a mailed sign-in code from auth-forge's dev mailbox**, whose route, conditions and token [`AUTH_HOST.md`][ah-5] §5 owns.

## 6. What a disabled client or revoked grant answers

**When an administrator revokes a user's grant, the app's next request for that user redirects with `302` to the app's own sign-in route.**
`tests/workerd/central.workerd.ts` › `refuses the fixture's next request once an administrator revokes the account's grant on auth-forge` holds
this.

**When an administrator disables the app's client, the app answers its next request for a signed-in visitor with `503`** (`AUTH_CENTRAL.md` §6).
`tests/workerd/central.workerd.ts` › `answers the fixture's next request 503 once an administrator disables its client on auth-forge, the back
channel refusing the client` holds this.

[ah-4]: ./AUTH_HOST.md#4-first-administrator-through-the-approval-code
[ah-5]: ./AUTH_HOST.md#5-logging-excludes-addresses-codes-and-secrets
[ah-7]: ./AUTH_HOST.md#7-hostname-and-passkey-rp-id
[ah-9]: ./AUTH_HOST.md#9-browser-set-on-fixed-ports
