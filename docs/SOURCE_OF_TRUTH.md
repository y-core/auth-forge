---
title: Source of truth
description: "The register of which file owns each fact about this Worker, so prose in docs/ or CLAUDE.md cites the file and restates none of it."
defers:
  - node_modules/@y-core/forge/warden/canon/shared/AGENT_GUIDE.md
  - node_modules/@y-core/forge/warden/canon/apps/FORGE_CONSUMPTION.md
---

# Source of truth

## 1. Facts this repository owns

| Fact owned | File that owns it |
| --- | --- |
| Bindings, vars, required secrets, the cron trigger, and each rate limit's size and period | `wrangler.jsonc` |
| Binding and var types | `src/app/env.schema.ts`, generated from `wrangler.jsonc` by `forge cf gen env` |
| Vars a deployment may leave unset | `config/env.config.ts` |
| Secret declarations and the lifetimes a key rotation waits out | `src/app/secrets.ts` |
| The config schema, canonical origin, site name, production CSP, origin allowlist, key rings, health-check access, log redaction, rate-limit policies, slow-query threshold and authenticator-secret idle period | `src/app/config.ts` |
| The CSP additions, mail transport and passkey RP ID of each build, and the alias that selects them | `src/app/relax.dev.ts`, `src/app/relax.strict.ts`, `package.json` `imports` |
| The global middleware chain, and what maintenance leaves open | `src/app/middleware.ts` |
| The composition root, and the order of middleware, routes and assets | `src/worker.ts` |
| The back channel's entrypoint export | `src/worker.ts` (`AuthBackChannel`) |
| The auth host's mount: brand, session, second-factor offers, notifier and guard options | `src/auth/app/auth.ts` |
| The auth route maps' bases and the approval path | `src/auth/app/routes.ts` |
| This Worker's own route paths and methods | `src/routes.ts` |
| The document shell every page renders into | `src/views/shell.tsx` |
| The browser entry the client bundle builds from | `src/client/main.ts` |
| The gate's steps and tiers | `config/steps.config.ts` |
| The paths each `warden check` rule skips, with the reason | `config/detector-excludes.config.ts` |
| What the hourly purge and the database health check may cost in D1 queries, and the reason for each allowance | `tests/query-budget.ts` |
| Runtime-module fakes for the test runner | `tests/cloudflare-workers.ts`, `bunfig.toml` |
| Which suite covers each `TESTING.md` §5a guard row on each guard group and secret-guarded route, and which rows none covers | `docs/GUARD_COVERAGE.md` |
| The database's schemas and their order, and where its seeds, migrations and snapshot live | `config/db.config.ts` |
| The site's served pages, robots rules and zone allow-list | `config/site.config.ts` |
| The asset build's inputs, outputs and public paths | `config/assets.config.ts`, `config/paths.ts` |
| The production setup held outside this repository, the first deployment and each one after it, the backup schedule, retention and restore, and the maintenance steps | `docs/DEPLOYMENT.md` |
| This host's rulings where forge leaves the choice to it, and its threat checklist | `docs/AUTH_HOST.md` |
| What a relying app binds, names and registers, and how it runs beside this host | `docs/INTEGRATION.md` |

## 2. Facts forge owns for this host

| Fact owned | File that owns it |
| --- | --- |
| The sign-in flows, second factors and recovery codes | `@y-core/forge/auth` |
| The sign-in, account and admin routes and pages | `@y-core/forge/auth/web` |
| The email-change confirmation's route, guard group, answers and page | `@y-core/forge/auth/web` (`defineAccountRoutes`' `emailChangeConfirm`, the `account.emailChangeConfirm` group in `AUTH_ROUTE_GROUPS`, `createEmailChangeConfirmActions`, `EmailChangeConfirmView`) |
| The code+PKCE exchange, client grants, client events, back-channel methods and their admin pages | `@y-core/forge/auth/issuer` |
| The glyph names the auth views draw | `@y-core/forge/auth/web` (`AuthIconName`) |
| The auth tables and the issuer tables | `@y-core/forge/auth/schema.sql`, `@y-core/forge/auth/issuer/schema.sql` |

These facts are edited in forge's source, `/src/forge/src/auth`, and never in this repository (`FORGE_CONSUMPTION.md` §3a).
