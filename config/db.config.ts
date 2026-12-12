import { defineDbConfig, deriveForgeSchemaSpecifier } from "@y-core/forge/tooling/db/host";

export const dbConfig = defineDbConfig({
  // Loaded in this order, so a file with a FOREIGN KEY comes after the file declaring its target.
  schemas: [deriveForgeSchemaSpecifier("auth"), deriveForgeSchemaSpecifier("auth/issuer")],
  seeds: ["config/db/seeds"],
  migrations: "config/db/migrations",
  snapshot: "config/db/schema.snapshot.json",
});
