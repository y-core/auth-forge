---
title: Database rulings
description: "The local rulings on this Worker's D1 database, where it departs from forge's migration rules and until when."
---

# Database rulings

> Owns where this Worker's D1 database departs from forge's migration rules: before the first remote apply, the first migration is recomposed in
> place (§1). Which schemas compose the database, and where its migrations live, is `config/db.config.ts`'s. How a migration is composed and
> applied is forge's, and this document restates none of it.
>
> Reader: a developer who changes the declared schema, or a reviewer who finds the first migration edited, and needs to know whether that is
> allowed.
>
> Defers to: `DATABASE_MANAGEMENT.md` §1 and §4a for forward-only migrations and the `mismatch` state; `DATABASE_BACKUPS.md` §5 for what a reset
> refuses; `AGENT_GUIDE.md` §8a for the normative words.

---

## 0. Quick Reference

- §1 Recomposing migration `0001` before any remote apply: why no `0002` is written yet, what it costs a local database, and when
  forge's rule takes over

---

## 1. Recomposing migration `0001` before any remote apply

**While no remote D1 database has applied a migration, a schema change shall recompose `0001_schema.sql` in place, and shall not compose a
`0002`.** The change deletes the file and runs `bun run db:compose schema`, which composes it again against an empty history. The one migration
then states the whole declared schema.

**This amends forge's `DATABASE_MANAGEMENT.md` §1**, under which an applied migration is never edited and a new one is numbered above every
applied migration. That rule protects a database that has applied the file. No such database exists yet: the `d1_databases` entry in
`wrangler.jsonc` names only the local placeholder database, and the Worker is unroutable ([`AUTH_HOST.md`][ah-7] §7). Recomposing keeps the
history that the first remote apply receives to one migration. Otherwise that history would hold a chain of steps that no deployed database ever
passed through.

**The cost falls on a local database that applied an earlier `0001_schema.sql`.** `bun run db:status` reports the file as `mismatch`, because
its bytes differ from the checksum recorded at apply time (`DATABASE_MANAGEMENT.md` §4a). To repair it, run `bun run db:reset`, then
`bun run db:migrate`. If the database holds rows that no recent dump describes, the reset is refused (`DATABASE_BACKUPS.md` §5). Run
`bun run db:backup` first, or pass `--allow-unbacked` when the rows are disposable.

**The ruling ends at the first apply to a remote D1 database.** From that apply on, forge's `DATABASE_MANAGEMENT.md` §1 holds with no local
amendment: `0001_schema.sql` is never edited again, and each schema change composes a new migration. The change that makes the first remote apply
deletes this section.

[ah-7]: ./AUTH_HOST.md#7-hostname-and-passkey-rp-id
