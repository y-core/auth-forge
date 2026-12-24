---
title: Integrating a relying app
description: "What a relying app binds, names, registers and runs to sign its visitors in through auth-forge, in each of its environments."
defers:
  - node_modules/@y-core/forge/src/auth/relying/README.md
  - node_modules/@y-core/forge/docs/AUTH_MOUNTING.md
  - node_modules/@y-core/forge/docs/AUTH_CENTRAL.md
  - docs/AUTH_HOST.md
  - node_modules/@y-core/forge/warden/canon/shared/AGENT_GUIDE.md
---

# Integrating a relying app

## 1. Service and issuer for each environment

**A relying app binds `AUTH` to the `AuthBackChannel` entrypoint of the auth-forge Worker its environment is served beside, and names that
Worker's origin as `AUTH_ISSUER`.** `wrangler.jsonc` owns each Worker name, and `src/worker.ts` owns the entrypoint's export name. How the binding
is declared and typed is the forge relying README's, "Getting started" (`AUTH_MOUNTING.md` §9b).

| Relying app's environment | `service` | `entrypoint` | `AUTH_ISSUER` |
| --- | --- | --- | --- |
| Top level, deployed | `auth-forge` | `AuthBackChannel` | `https://auth-forge.com` ([`AUTH_HOST.md`][ah-7] §7) |
| `env.dev` | `auth-forge-dev` | `AuthBackChannel` | The `--origin` that §4's dev command passes |
| `env.test` | `auth-forge-test` | `AuthBackChannel` | `https://auth.localhost:8790`, the origin §4's test command serves |

**`AUTH_ISSUER` is the origin auth-forge sends as `iss`** ([`AUTH_HOST.md`][ah-7] §7). A workerd spec of the app's own serves auth-forge beside
it and binds its client as the forge testing README shows, in "Registering a client in a workerd spec".

**Starter, at `/src/starter`, is the worked example of the `env.dev` and `env.test` values**: its `wrangler.jsonc` and its
`tests/integration/auth/README.md`.

## 2. Registering an app as a client

**Register the app with `forge auth client add`, run from `/src/auth-forge`.** The values to configure, the flags for each environment, the URIs
and the access policy are the `forge auth` README's, which `AUTH_MOUNTING.md` §9c links. `tests/browser/global.setup.ts`
registers the relying fixture for a test run.

## 3. Granting access through the admin pages

**An administrator grants a user access on the client's members page, `/admin/clients/<client id>/members`, which the client's page under
`/admin/clients` links to.** The administrator changes or revokes that grant on the user's grants page, `/admin/users/<user id>/grants`. Who an
`invite` client admits is `AUTH_CENTRAL.md` §2b, and how the first administrator is claimed is [`AUTH_HOST.md`][ah-4] §4.

## 4. Running both Workers side by side

**Start auth-forge first, from `/src/auth-forge`, then the app, each as a process of its own** (`AUTH_MOUNTING.md` §9d for the separate
processes). The app's `AUTH` binding finds auth-forge over wrangler's dev registry, and two wranglers booting at once collide. Each command
below builds the assets first, because the `dev` script runs `build:assets` before `forge cf dev`. Without `--port` and `--origin`, `forge cf dev` serves the
profile's default origin, or the one the uncommitted `.forge/settings.json` names.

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
