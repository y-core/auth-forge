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
| Top level, deployed | `auth-forge` | `AuthBackChannel` | `https://auth-forge.com` ([`AUTH_HOST.md`](./AUTH_HOST.md#7-hostname-and-passkey-rp-id) §7) |
| `env.dev` | `auth-forge-dev` | `AuthBackChannel` | The `--origin` that §4's dev command passes |
| `env.test` | `auth-forge-test` | `AuthBackChannel` | `https://auth.localhost:8790`, the origin §4's test command serves |

**`AUTH_ISSUER` is the origin auth-forge sends as `iss`** ([`AUTH_HOST.md`](./AUTH_HOST.md#7-hostname-and-passkey-rp-id) §7). A workerd spec of the
app's own serves auth-forge beside it and binds its client as the forge testing README shows, in "Registering a client in a workerd spec".

**Starter, at `/src/starter`, is the worked example of the `env.dev` and `env.test` values**: its `wrangler.jsonc` and its
`tests/integration/auth/README.md`.

## 2. Registering an app as a client

**Register the app with `forge auth client add`, run from `/src/auth-forge`.** The values to configure, the flags for each environment, the URIs
and the access policy are the `forge auth` README's, which `AUTH_MOUNTING.md` §9c links. `tests/browser/global.setup.ts`
registers the relying fixture for a test run.

## 3. Granting access through the admin pages

**An administrator reaches every admin page from the console's navigation bar, which the Administration row on `/account` opens.** How the first
administrator is claimed is [`AUTH_HOST.md`](./AUTH_HOST.md#4-first-administrator-through-the-approval-code) §4.

| To | Open |
| --- | --- |
| Grant a user access, or invite an address | Apps, the app, then its members page |
| Change or revoke a user's access | Users, the user, then "Change access" |
| List the roles the app knows | Apps, then the app |

**List the app's roles once you know them** (`AUTH_CENTRAL.md` §2b).

**When the console reports an address as invited, tell the person yourself.** Why, how long the invitation lasts, how it is claimed and who
an `invite` client admits are `AUTH_CENTRAL.md` §2b. `tests/workerd/central.workerd.ts` asserts the claim, in its case on an invited person.

**To answer a visitor without access in the app's own page, follow the forge relying README**, "Answering a visitor who has no access".

## 4. Running both Workers side by side

**Start auth-forge first, from `/src/auth-forge`, then the app, each as a process of its own** (`AUTH_MOUNTING.md` §9d for the separate
processes). The app's `AUTH` binding finds auth-forge over wrangler's dev registry, and two wranglers booting at once collide. Each command
below builds the assets first, because the `dev` script runs `build:assets` before `forge cf dev`. Without `--port` and `--origin`, `forge cf dev`
serves the profile's default origin, or the one the uncommitted `.forge/settings.json` names.

**Serve auth-forge's dev profile with `bun run dev -- --port <port> --origin https://auth.localhost:<port>`.** That origin is the issuer of the
app's `env.dev`. Starter's committed `env.dev` names one.

**Serve auth-forge's tests profile with `bun run dev -- --tests --port 8790 --origin https://auth.localhost:8790`.** That origin is the issuer of
the app's `env.test`.

**If auth-forge's own browser set is running, an app's test run cannot serve beside it.** That set serves auth-forge on port 8790 and the relying
fixture on port 8791 (`tests/browser/hosts.ts`, [`AUTH_HOST.md`](./AUTH_HOST.md#9-browser-set-on-fixed-ports) §9), and an app's test run serves
auth-forge on 8790. Stop one run before you start the other.

**A test run reads a mailed sign-in code from auth-forge's dev mailbox**, whose route and token
[`AUTH_HOST.md`](./AUTH_HOST.md#5-logging-excludes-addresses-codes-and-secrets) §5 owns.

## 6. What a disabled client or revoked grant answers

**When an administrator revokes a user's grant, the app's next request for that user redirects with `302` to the app's own sign-in route.**

**When an administrator disables the app's client, the app answers its next request for a signed-in visitor with `503`** (`AUTH_CENTRAL.md` §6).

`tests/workerd/central.workerd.ts` asserts both, in its cases on a revoked grant and on a disabled client.
