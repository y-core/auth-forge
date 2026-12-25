---
title: Database rulings
description: "Where this Worker's D1 database departs from forge's migration rules: the first migration is recomposed in place until a remote database applies it."
defers:
  - node_modules/@y-core/forge/docs/DATABASE_MANAGEMENT.md
  - node_modules/@y-core/forge/docs/DATABASE_BACKUPS.md
  - node_modules/@y-core/forge/warden/canon/shared/AGENT_GUIDE.md
---

# Database rulings

## 1. Recomposing migration `0001` before any remote apply

**While no remote D1 database has applied a migration, a schema change shall recompose `0001_schema.sql` in place, and shall not compose a
`0002`.** The change deletes the file and runs `bun run db:compose schema`, which composes it again against an empty history. The one migration
then states the whole declared schema.

**This amends forge's `DATABASE_MANAGEMENT.md` §1 and §4**, which number each change as a new migration and never edit an applied one. Those rules
protect a database that has applied the file. None exists yet: `d1_databases` in `wrangler.jsonc` names only the local placeholder, and the Worker is
unroutable ([`AUTH_HOST.md`][ah-7] §7). Recomposing spares the first remote apply a chain of steps that no deployed database ever passed through.

**The cost falls on a local database that applied an earlier `0001_schema.sql`.** `bun run db:status` reports the file as `mismatch`, because
its bytes differ from the checksum recorded at apply time (`DATABASE_MANAGEMENT.md` §4). To repair it, run `bun run db:reset`, then
`bun run db:migrate`. If the database holds rows that no recent dump describes, the reset is refused (`DATABASE_BACKUPS.md` §5). Run
`bun run db:backup` first, or pass `--allow-unbacked` when the rows are disposable.

**The ruling ends at the first apply to a remote D1 database.** From that apply on, forge's `DATABASE_MANAGEMENT.md` §1 and §4 hold with no local
amendment: `0001_schema.sql` is never edited again, and each schema change composes a new migration. The change that makes the first remote apply
deletes this section.

[ah-7]: ./AUTH_HOST.md#7-hostname-and-passkey-rp-id
