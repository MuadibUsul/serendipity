/**
 * Self-contained production database migration runner for `serendipity-migrate`.
 *
 * Enforces `@serendipity/config` environment & TLS isolation before running
 * `node-pg-migrate` against `/app/infra/migrations`, so a misconfigured prod
 * container refuses to touch a dev/staging/non-TLS database.
 *
 * Usage:
 *   node dist/migrate.js up            # apply all pending migrations (default)
 *   node dist/migrate.js down [count]  # roll back `count` migrations (default: 1)
 */
import process from "node:process";
import { URL, fileURLToPath } from "node:url";

import { formatProblems, loadConfig } from "@serendipity/config";
import { NORTH_AMERICA_SEED_VENUES, seedLaunchVenues } from "../../packages/db/src/seed.ts";
import { runner } from "node-pg-migrate";
import pg from "pg";

const DEFAULT_MIGRATIONS_DIR = fileURLToPath(new URL("../migrations", import.meta.url));

async function main() {
  const directionArg = process.argv[2] ?? "up";
  if (directionArg !== "up" && directionArg !== "down") {
    process.stderr.write(
      `invalid migration direction "${directionArg}" (expected "up" or "down")\n`,
    );
    process.exit(1);
  }

  const rawCount = process.argv[3];
  let count = directionArg === "up" ? Number.POSITIVE_INFINITY : 1;
  if (rawCount !== undefined) {
    const parsed = Number(rawCount);
    if (!Number.isInteger(parsed) || parsed < 1) {
      process.stderr.write(`invalid migration count "${rawCount}" (expected positive integer)\n`);
      process.exit(1);
    }
    count = parsed;
  }

  const migrateUrl = process.env.MIGRATE_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim();
  const loaded = loadConfig({
    ...process.env,
    DATABASE_URL: migrateUrl,
  });

  if (!loaded.ok) {
    process.stderr.write(`${formatProblems(loaded.problems)}\n`);
    process.exit(1);
  }

  const migrationsDir = process.env.MIGRATIONS_DIR?.trim() || DEFAULT_MIGRATIONS_DIR;

  const applied = await runner({
    databaseUrl: loaded.config.database.url,
    dir: migrationsDir,
    direction: directionArg,
    count,
    migrationsSchema: "public",
    migrationsTable: "schema_migrations",
    checkOrder: true,
    singleTransaction: true,
    log: (message) => {
      process.stdout.write(`${message}\n`);
    },
  });

  let seededVenues = null;
  if (directionArg === "up" && process.env.SKIP_VENUE_SEED !== "true") {
    const client = new pg.Client({ connectionString: loaded.config.database.url });
    await client.connect();
    try {
      seededVenues = await seedLaunchVenues(client, NORTH_AMERICA_SEED_VENUES);
    } finally {
      await client.end();
    }
  }

  const names = applied.map((item) => item.name);
  process.stdout.write(
    `${JSON.stringify({
      status: "ok",
      env: loaded.config.env,
      direction: directionArg,
      appliedCount: names.length,
      migrations: names,
      seededVenues,
    })}\n`,
  );
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : "unknown migration failure";
  process.stderr.write(`migration failed: ${message}\n`);
  process.exit(1);
});
