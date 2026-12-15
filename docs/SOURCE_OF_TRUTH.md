---
title: Source of truth
description: "The register of which file owns each fact about this Worker, so prose in docs/ or CLAUDE.md cites the file and restates none of it."
---

# Source of truth

> The register of _fact owned_ against _file that owns it_ for this Worker. A file named here is authoritative over any prose about the same fact
> in `docs/` or `CLAUDE.md`, and a document that contradicts it is wrong by default. The register carries no rules of its own.
>
> Reader: a developer or agent who is about to state a binding, a limit, a route or a flow in prose, and needs the file to cite instead.
>
> Defers to: `AGENT_GUIDE.md` §8 for what the register is and what makes a good row; `FORGE_CONSUMPTION.md` §3c for where a change to a
> forge-owned fact goes.

---

## 0. Quick Reference

- §1 Facts this repository owns: each fact this Worker decides, and the one file that decides it
- §2 Facts forge owns for this host: the auth protocol and its tables, owned by the installed library

---

## 1. Facts this repository owns

| Fact owned | File that owns it |
| --- | --- |
| The Worker's bindings, vars, required secrets, cron trigger, and each rate-limit binding's limit and period | `wrangler.jsonc` |
| The binding and var types | `src/app/env.schema.ts`, generated from `wrangler.jsonc` by `forge cf gen env` |
| The vars a deployment may leave unset | `config/env.config.ts` |
| Each secret's kind, source and schema, and the lifetimes a key rotation waits out | `src/app/secrets.ts` |
| The config schema, the canonical origin, the site name, the production security-header policy, the origin allowlist, the deep health check's access, the auth key ring and each guard group's rate-limit policy | `src/app/config.ts` |
| The development CSP additions, mail transport and passkey offer, and the alias that selects them | `src/app/relax.dev.ts`, `src/app/relax.strict.ts`, `package.json` `imports` |
| The global middleware chain, its log redaction and the rate-limit binding declarations | `src/app/middleware.ts` |
| The composition root, the document shell it registers with the asset hrefs, and the order of middleware, routes and assets | `src/worker.ts` |
| The back channel's entrypoint export, built by forge's `createAuthBackChannelEntrypoint` | `src/worker.ts` (`AuthBackChannel`) |
| The auth host's mount: its route maps and bases, its brand, the session, the second-factor offers, the notifier wiring, the email-change link's URL and every guard contribution's options | `src/auth/app/auth.ts` |
| This Worker's own route paths and methods | `src/routes.ts` |
| The document shell every page renders into | `src/views/shell.tsx` |
| The browser entry the client bundle builds from | `src/client/main.ts` |
| What the gate runs, and the tiers that list each step | `config/steps.config.ts` |
| The runtime-module fakes the test runner preloads | `tests/cloudflare-workers.ts`, `bunfig.toml` |
| Which test case covers each `TESTING.md` §5a guard row on each guard group, and which rows no case covers | `docs/GUARD_COVERAGE.md` |
| Which schemas compose the database and in what order, and where its seeds, migrations and snapshot live | `config/db.config.ts` |
| The site's origin, its served pages, its robots rules and its zone allow-list | `config/site.config.ts` |
| The asset build's stylesheet, client bundle, sprite and its pinned glyphs, the `robots.txt` and `sitemap.xml` it writes, and public paths | `config/assets.config.ts`, `config/paths.ts` |
| Whether a schema change recomposes the first migration or composes the next one, and when that ends | `docs/DATABASE.md` |
| The session storage, which rate-limit binding covers each guard group and why, the CSP `form-action` posture, first administrator, logging, the dev mailbox, purge, hostname and RP ID this host chose | `docs/AUTH_HOST.md` |
| What a relying app binds and names in each environment to sign in through this host, where it registers, and how it runs beside this host | `docs/INTEGRATION.md` |

---

## 2. Facts forge owns for this host

| Fact owned | File that owns it |
| --- | --- |
| The sign-in flows, second factors and recovery codes | `@y-core/forge/auth` |
| The sign-in, account and admin routes and pages | `@y-core/forge/auth/web` |
| The email-change confirmation: its route, its guard group, what it answers for each outcome and its page | `@y-core/forge/auth/web` (`defineAccountRoutes`' `emailChangeConfirm`, the `account.emailChangeConfirm` group in `AUTH_ROUTE_GROUPS`, `createEmailChangeConfirmActions`, `EmailChangeConfirmView`) |
| The code+PKCE exchange, client grants, the client-event record, the back-channel methods and the clients and grants pages | `@y-core/forge/auth/issuer` |
| The glyph names the auth views draw, and so the names the sprite covers | `@y-core/forge/auth/web` (`AuthIconName`) |
| The auth tables and the issuer tables | `@y-core/forge/auth/schema.sql`, `@y-core/forge/auth/issuer/schema.sql` |

These facts are edited in forge's source, `/src/forge/src/auth`, and never in this repository.
