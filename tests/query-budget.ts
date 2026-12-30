import { AUTH_LAPSED_ACCESS_TOKEN_TTL_MS, AUTH_SECURITY_EVENT_TTL_MS, AUTH_UNVERIFIED_USER_TTL_MS } from "@y-core/forge/auth";
import type { LogRecord } from "@y-core/forge/logging";
import { err, ok } from "@y-core/forge/result";
import type { Result } from "@y-core/forge/result";
import type { D1Database } from "@y-core/forge/storage/db";
import { buildRequest, captureLogs, createQuietChannel, createTestContext } from "@y-core/forge/testing";
import { defineQueryBudgets } from "@y-core/forge/testing/d1";
import type { QueryOperationRun } from "@y-core/forge/testing/d1";

import { resolveAuthRing, TOTP_SECRET_IDLE_MS } from "../src/app/config";
import { devWiring } from "../src/app/relax.strict";
import type { AppEnv, AppLogChannels } from "../src/app/types";
import { createAuthHost } from "../src/auth/app/auth";
import { createConfigEnv } from "./env";

const DAY = 86_400_000;

// 2026-08-03T09:00Z.
const NOW = 1_785_747_600_000;

const RECENT = NOW - DAY;

const LIVE_UNTIL = NOW + DAY;

// Older than the longest lifetime any stage keeps a row for.
const LAPSED = NOW - AUTH_SECURITY_EVENT_TTL_MS - DAY;

// `large` holds more than the 1000 rows, or 100 accounts, that one pass deletes, so it shows the repeat passes.
// The live `tombstones` alone pass `maxRowsRead`'s headroom, so a scan that stops ending at the first of them breaks the cap.
const SEED_COUNTS = {
  small: { live: 4, tombstones: 4, lapsed: { rows: 3, accounts: 3 } },
  large: { live: 300, tombstones: 20_000, lapsed: { rows: 1100, accounts: 150 } },
} as const;

type Cell = string | number | null;

interface SeedTable {
  readonly name: string;
  // Written as hex here and stored as bytes.
  readonly blobs: readonly string[];
  readonly rows: readonly Readonly<Record<string, Cell>>[];
}

const range = <T>(count: number, make: (index: number) => T): T[] => Array.from({ length: count }, (_, index) => make(index));

const hex = (value: number, digits: number): string => value.toString(16).padStart(digits, "0");

const idAt = (at: number, index: number): string => {
  // A UUIDv7, since the event purges read a row's age from its id.
  return `${hex(at, 12)}70008${hex(index, 15)}`;
};

const hashAt = (at: number, index: number): string => idAt(at, index).repeat(2);

const clientId = idAt(RECENT, 0);

function createEnv(DB?: QueryOperationRun["db"]): AppEnv {
  return createConfigEnv({ SITE_ORIGIN: "https://example.com", DB });
}

async function buildSeedTables({ live, tombstones, lapsed }: (typeof SEED_COUNTS)["small" | "large"]): Promise<readonly SeedTable[]> {
  const activeKid = Uint8Array.fromBase64((await resolveAuthRing(createEnv())).activeKeyId, { alphabet: "base64url" }).toHex();
  const retiredKid = "00".repeat(activeKid.length / 2);

  const owner = (index: number) => idAt(RECENT, index % live);
  const liveAndLapsed = <T>(make: (at: number, index: number) => T): T[] => [
    ...range(live, (index) => make(RECENT, index)),
    ...range(lapsed.rows, (index) => make(LAPSED, index)),
  ];
  const expiry = (at: number) => (at === RECENT ? LIVE_UNTIL : NOW - 1);

  const user = (at: number, index: number, verifiedAt: number | null) => ({
    id: idAt(at, index),
    email: `person-${at}-${index}@example.test`,
    email_key: `person-${at}-${index}@example.test`,
    email_verified_at: verifiedAt,
    created_at: at,
    updated_at: at,
  });
  const idleAccount = (index: number) => idAt(LAPSED, index);
  const factor = (id: string, userId: string, kid: string, at: number) => ({
    id,
    user_id: userId,
    kind: "totp-app",
    secret: `${kid}${"01".repeat(32)}`,
    last_verified_at: at,
    confirmed_at: at,
    created_at: at,
    updated_at: at,
  });

  return [
    {
      name: "auth_users",
      blobs: ["id"],
      rows: [
        ...range(live, (index) => user(RECENT, index, RECENT)),
        ...range(lapsed.accounts, (index) => user(LAPSED, index, LAPSED)),
        ...range(lapsed.accounts, (index) => user(NOW - AUTH_UNVERIFIED_USER_TTL_MS - DAY, index, null)),
      ],
    },
    {
      name: "auth_clients",
      blobs: ["id", "secret_hash"],
      rows: [
        {
          id: clientId,
          slug: "notes",
          name: "Notes",
          redirect_uris: "[]",
          post_logout_uris: "[]",
          secret_hash: hashAt(RECENT, 0),
          created_at: RECENT,
          updated_at: RECENT,
        },
      ],
    },
    {
      name: "auth_challenges",
      blobs: [],
      rows: liveAndLapsed((at, index) => ({ key: `auth:challenge||${at}-${index}`, value: "{}", expires_at: expiry(at) })),
    },
    { name: "auth_nonces", blobs: [], rows: liveAndLapsed((at, index) => ({ key: `auth:nonce||${at}-${index}`, expires_at: expiry(at) })) },
    {
      name: "auth_sessions",
      blobs: ["id", "token_hash", "user_id"],
      rows: liveAndLapsed((at, index) => ({
        id: idAt(at, index),
        token_hash: hashAt(at, index),
        user_id: owner(index),
        signed_in_at: at,
        last_seen_at: at,
        expires_at: expiry(at),
      })),
    },
    {
      name: "auth_security_events",
      blobs: ["id", "user_id"],
      rows: liveAndLapsed((at, index) => ({ id: idAt(at, index), user_id: owner(index), type: "signed-in", at })),
    },
    {
      name: "auth_access_tokens",
      blobs: ["id", "user_id", "token_hash"],
      rows: liveAndLapsed((at, index) => ({
        id: idAt(at, index),
        user_id: owner(index),
        token_hash: hashAt(at, index),
        label: "Token",
        scopes: "[]",
        expires_at: at === RECENT ? LIVE_UNTIL : NOW - AUTH_LAPSED_ACCESS_TOKEN_TTL_MS - DAY,
        created_at: at,
      })),
    },
    {
      name: "auth_user_tombstones",
      blobs: ["user_id"],
      // The purge stops at the first deletion still inside its lifetime, so the lapsed ones come first in `seq` order.
      rows: range(lapsed.rows + tombstones, (index) => {
        const at = index < lapsed.rows ? LAPSED : RECENT;
        return { seq: index + 1, user_id: idAt(at, 1_000_000 + index), deleted_at: at };
      }),
    },
    {
      name: "auth_factors",
      blobs: ["id", "user_id", "secret"],
      rows: [
        ...range(live, (index) => factor(idAt(RECENT, index), owner(index), activeKid, RECENT)),
        ...range(lapsed.accounts, (index) => factor(idAt(LAPSED, index), idleAccount(index), retiredKid, NOW - TOTP_SECRET_IDLE_MS - DAY)),
      ],
    },
    {
      name: "auth_recovery_codes",
      blobs: ["id", "user_id", "code_hash"],
      // The purge keeps the secret of an account with no other way to step up.
      rows: range(lapsed.accounts, (index) => ({
        id: idAt(LAPSED, index),
        user_id: idleAccount(index),
        code_hash: hashAt(LAPSED, index),
        created_at: LAPSED,
      })),
    },
    {
      name: "auth_client_events",
      blobs: ["id", "client_id"],
      rows: liveAndLapsed((at, index) => ({ id: idAt(at, index), client_id: clientId, action: "client-updated", at })),
    },
    {
      name: "auth_client_invitations",
      blobs: ["id", "client_id"],
      rows: liveAndLapsed((at, index) => ({
        id: idAt(at, index),
        client_id: clientId,
        email_key: `invited-${at}-${index}@example.test`,
        role: "member",
        created_at: at,
        expires_at: expiry(at),
      })),
    },
  ];
}

function insertInto(db: D1Database, { name, blobs, rows }: SeedTable) {
  const columns = Object.keys(rows[0] ?? {});
  const values = columns.map((column) => (blobs.includes(column) ? `unhex(value ->> '${column}')` : `value ->> '${column}'`));
  return db.prepare(`INSERT INTO ${name} (${columns.join(", ")}) SELECT ${values.join(", ")} FROM json_each(?)`).bind(JSON.stringify(rows));
}

function openHost(logChannels: AppLogChannels) {
  return createAuthHost(devWiring(), logChannels);
}

function hasDeleted({ deleted, purged }: Readonly<Record<string, unknown>> = {}): boolean {
  if (Array.isArray(deleted)) return deleted.length > 0 && deleted.every(({ rows }: { readonly rows: number }) => rows > 0);
  return Number(deleted ?? purged) > 0;
}

const PURGE_STAGES = ["auth.purge.ephemera", "auth.purge.totp", "auth.purge.clientEvents", "auth.purge.invitations"];

function expectEveryStageDeleted(records: readonly LogRecord[]): Result<void, Error> {
  // A stage that finds nothing to delete would pass without showing its cost.
  const idle = PURGE_STAGES.filter((stage) => !records.some(({ message, data }) => message === stage && hasDeleted(data)));
  return idle.length === 0 ? ok(undefined) : err(new Error(`found nothing to delete: ${idle.join(", ")}`));
}

/** What the hourly purge (`docs/AUTH_HOST.md` §6) and the database health check may cost in D1 queries. */
export const queryBudgets = defineQueryBudgets({
  maxBytes: 4_000,
  wideColumns: ["secret"],
  async seed(db, size) {
    await db.batch((await buildSeedTables(SEED_COUNTS[size])).map((table) => insertInto(db, table)));
  },
  operations: [
    {
      name: "auth.purge",
      // Each cap is the large seed's measured peak and a quarter over it.
      budget: {
        maxRowsRead: 59_895,
        maxRowsWritten: 11_563,
        maxBytes: 157_415,
        allow: {
          "scan:auth_user_tombstones": "The deletions are logged in `seq` order, so the scan ends at the first one still inside its lifetime.",
          "round-trips": "The purge sends one more bounded pass for each step's worth of lapsed rows, eight a table at most.",
          repeat: "Each pass deletes at most 1000 rows, or 100 accounts, so that no one statement holds the database for the whole backlog.",
          unbounded: "`RETURNING` answers one key per deleted row, and the `LIMIT` inside the delete holds a pass to 1000 of them.",
        },
      },
      async run({ db }) {
        const { channel, records } = captureLogs();
        await openHost(() => [channel]).purge(createEnv(db), NOW);
        return expectEveryStageDeleted(records);
      },
    },
    {
      name: "health.db",
      async run({ db }) {
        const { healthChecks } = openHost(() => [createQuietChannel()]);
        const context = createTestContext(buildRequest("/api/health/deep"), { env: createEnv(db) });
        return (await healthChecks.db(context)) ? ok(undefined) : err(new Error("the database health check answered false"));
      },
    },
  ],
});
