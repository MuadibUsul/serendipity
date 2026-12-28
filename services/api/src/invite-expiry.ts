/**
 * Scheduled expiry of date invitations (ser-p04-02). Run at least once per
 * minute in each environment. Answers past the deadline are refused even
 * between runs; this job moves the dates to EXPIRED and their pending
 * invitations to expired, each audited.
 */
import { formatProblems, loadConfig } from "@serendipity/config";
import { pgInvitationRepository } from "@serendipity/db/invitations";
import pg from "pg";

import { safeError } from "./logging.js";

const BATCH_LIMIT = 100;
const MAX_BATCHES_PER_RUN = 100;

async function main(): Promise<void> {
  const loaded = loadConfig(process.env);
  if (!loaded.ok) {
    process.stderr.write(`${formatProblems(loaded.problems)}\n`);
    process.exitCode = 1;
    return;
  }
  const pool = new pg.Pool({
    connectionString: loaded.config.database.url,
    application_name: "serendipity-invite-expiry",
    max: 2,
    connectionTimeoutMillis: 3_000,
    query_timeout: 15_000,
    statement_timeout: 15_000,
    idleTimeoutMillis: 10_000,
  });
  const state = { stopping: false };
  const onStop = () => {
    state.stopping = true;
  };
  process.once("SIGTERM", onStop);
  process.once("SIGINT", onStop);
  try {
    const invitations = pgInvitationRepository(pool);
    let expired = 0;
    let batches = 0;
    let batch: number;
    do {
      batch = await invitations.expireDue(new Date(), BATCH_LIMIT);
      expired += batch;
      batches += 1;
    } while (!state.stopping && batch === BATCH_LIMIT && batches < MAX_BATCHES_PER_RUN);
    process.stdout.write(`invite expiry closed ${String(expired)} dates\n`);
  } finally {
    process.off("SIGTERM", onStop);
    process.off("SIGINT", onStop);
    await pool.end();
  }
}

try {
  await main();
} catch (error) {
  const { type, code } = safeError(error, false);
  process.stderr.write(`invite expiry failed: ${type}${code === undefined ? "" : ` (${code})`}\n`);
  process.exitCode = 1;
}
