# CLAUDE.md

**auth-forge** is the fleet's central authentication Worker, on Cloudflare Workers + D1: email-OTP sign-in, TOTP and passkey second factors,
recovery codes and per-app grants, served to relying apps over code+PKCE and the `AuthBackChannel` Workers-RPC entrypoint from
`@y-core/forge/auth/issuer`.

**It has three customers, and every change states which it serves:** (a) people signing in, (b) relying apps integrating with it, (c) administrators
managing clients and grants.

The rules are the governing documents: the canon, which ships in the installed package under `warden/canon/` (`warden/CATALOGUE.md` lists it),
and this repository's own in `docs/`. Cite the canon by document and section (`AGENT_GUIDE.md` §1). A ruling of this repository's own goes in
`docs/`. Put each fact in its one home (`AGENT_GUIDE.md` §8).

Agents are `cc-plan` → `cc-dev` → `cc-test`, with `cc-doc`, `cc-prereview`, `cc-tester` and `cc-reviewer`. A task moved to review ends with the
`handoff` skill, which records its scope, `uncommitted` or `HEAD~<n>..HEAD`, and dispatches `cc-reviewer` to review it in place. On a clean verdict
`cc-tester` runs the full gate, and the task is committed on `main` once the user approves the commit; the user pushes (`AGENT_WORKFLOW.md` §5b). A
release the user asked for goes through the `release` skill, which commits and tags the release on `main` (`AGENT_WORKFLOW.md` §4b). A code review
starts with the `warden-review` skill.

Sessions and agents work in `/src/auth-forge`, the repository's own checkout, on `main`, one handoff at a time. No agent commits without the user's
approval, and none pushes, switches branch or makes a worktree (`AGENT_WORKFLOW.md` §4b).

When compacting, keep the task ids and their lanes, the epic, any open handoff, each in-review task's scope, the tree the open handoff's last
verdict block named, the reviewed but uncommitted task awaiting approval, and the last check.

## Checks

| Check | Command | When |
| --- | --- | --- |
| Interim | `bun run verify:static` | While writing — every step that judges the source without running it |
| Task | `bun run verify:unit` | Before a task moves to review; yours to run |
| Approval | `bun run verify` on the reviewed tree | Before the user approves a commit — sent to `cc-tester`; a release is gated by `verify:scheduled` in the release command instead |
| Browser spec | one spec, one engine | Only where a UI change needs confirming (`TESTING.md` §6e) |

These commands are not findable from `package.json`: `bun run verify --only <step>` runs one step, and `bun run verify --list` prints a
tier's steps. The steps live in `config/steps.config.ts`. `verify:scheduled` belongs to the release command and the daily cron
(`TESTING.md` §6e). Agents run it only through a release the user asked for.

`bun run verify --json` prints only the failures, each as `{ step, rule, file, line, message }`. `warden check --diff HEAD`
runs the register's review patterns over the uncommitted change and reports each hit with its triage.

Code Mode is a user-level opt-in: `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1` in the `env` of `~/.claude/settings.json`, on Claude Code v2.1.323 or
later in an interactive session. The agents that edit list `REPL`. `cc-prereview`, `cc-reviewer` and `cc-tester` do not list it, and their
instructions tell them to edit no file. They hold Bash, so nothing refuses a file one of them writes through the shell.

Use `bun lint` (not `oxlint` or `eslint`), `bun fmt` (not `prettier` or `oxfmt`), `bun check` (not `tsc`), and the hand-written types stub (not
a runtime-specific type package).

`bun run dev` builds assets and starts `forge cf dev`; `bun run build:assets` is the production asset build.

## Gotchas

- **`bun run dev:forge` replaces the installed forge with the `/src/forge` checkout.** Run it only to adopt unreleased forge, and again after each
  edit there. `bun i` restores the released forge from `package.json`, and undoes it.
- **devctl routes by the top-level `dev` block of `wrangler.jsonc`**, not `env.dev` (the forge cf README, "Setting the dev address in the
  wrangler `dev` block").
- **The protocol is forge's, not this repository's.** A change to a sign-in flow, the code+PKCE exchange, the back channel or the relying side
  goes to `/src/forge/src/auth`, filed in the forge ledger (`FORGE_CONSUMPTION.md` §3a). Here is composition only.
- **The `AuthBackChannel` entrypoint has no `fetch` member** and exposes exactly the back-channel methods; HTTP goes through the default export.
- **`forge cf gen env` types a service binding as `Fetcher`.** A relying app's `AUTH` binding is overridden to `AuthBackChannelBinding` in its `Env`.
- **A passkey's RP ID is permanent.** It is `auth-forge.com`, pinned in the strict `#app/relax` wiring (`docs/AUTH_HOST.md` §7); changing it
  orphans every registered passkey.
- **Never log an email address, an OTP code, a token or a secret** (`BOUNDARIES.md` §4a) — including inside the notifier and the mail transports.
  The one carve-out is the armed dev build's logging mail transport, forge's `createLoggingMailTransport` from `@y-core/forge/services/mail/dev`,
  imported only by `src/app/relax.dev.ts`: its log record is the delivery, so it writes the message; nothing else may (`docs/AUTH_HOST.md` §5).

## Where new code goes

Put code in the layer its concern belongs to, and never duplicate a capability the shared library already provides. **One composition root:**
`src/worker.ts` exports the HTTP app as its default `fetch`, the `AuthBackChannel` entrypoint and `scheduled` (`APP_ARCHITECTURE.md` §1); the
auth host is forge's `registerAuth`, `registerAuthIssuer` and their admin routes, mounted in `src/auth/app/auth.ts`. This host's local rulings
live in `docs/AUTH_HOST.md`.

| Adding… | Goes to | Recipe |
| --- | --- | --- |
| global middleware or a guard group | `src/app/middleware.ts`, in the boundaries order — never inline in a controller | `BOUNDARIES.md` §2a, §2b |
| a back-channel method | upstream in `/src/forge/src/auth/issuer`: `AuthBackChannel` in `src/worker.ts` is forge's `createAuthBackChannelEntrypoint` and holds no method of its own | `FORGE_CONSUMPTION.md` §3a |
| a mail send or a mail transport | forge's `@y-core/forge/services/mail`, chosen per build in `#app/relax` and wrapped by `createMailAuthNotifier` in `src/auth/app/auth.ts`; what forge lacks goes upstream to `/src/forge/src/services/mail` | `FORGE_CONSUMPTION.md` §1a, §3a |
| a fleet-brand page override | `src/brand/views/`, handed to forge through `views` — pure, no fetching | `APP_ARCHITECTURE.md` §2d |
| a policy value, configured scalar or binding | `src/app/config.ts` read through the validated accessor, and `wrangler.jsonc` | `APP_ARCHITECTURE.md` §3a |
| a protocol or flow change | upstream in `/src/forge/src/auth`, never a local workaround | `FORGE_CONSUMPTION.md` §3a, §3d |
| a change to what a relying app does | starter, at `/src/starter`, the reference consumer: filed in starter's own ledger and done in a starter session, never here | `AGENT_WORKFLOW.md` §5 |
| what auth-forge's specs need from a relying app | `tests/fixtures/relying/`, a test fixture wired with forge's public exports only | `FORGE_CONSUMPTION.md` §2a |
| a test | `tests/unit/`, `tests/seam/`, `tests/workerd/` or `tests/browser/`, by what the test needs | `TESTING.md` §2a |
| a local ruling or accepted risk | `docs/`, in a numbered section | `AGENT_GUIDE.md` §6d |

Every row names a concrete destination and a section-anchored recipe; a row that says only "see the docs" is unfinished.
