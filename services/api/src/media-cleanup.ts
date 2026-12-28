/** Scheduled deletion worker. Run at least once per minute in each environment. */
import { S3Client } from "@aws-sdk/client-s3";
import { formatProblems, loadConfig } from "@serendipity/config";
import { createAuthorizer } from "@serendipity/consent";
import { pgAuditSink, pgGrantSource, pgMediaRepository } from "@serendipity/db";
import { createMediaService, s3PrivateMediaStorage } from "@serendipity/media";
import pg from "pg";

import { safeError } from "./logging.js";

const MAX_PAGES_PER_RUN = 200;

async function main(): Promise<void> {
  const loaded = loadConfig(process.env);
  if (!loaded.ok) {
    process.stderr.write(`${formatProblems(loaded.problems)}\n`);
    process.exitCode = 1;
    return;
  }
  const bucket = process.env["MEDIA_BUCKET"]?.trim();
  const kmsKeyId = process.env["MEDIA_KMS_KEY_ID"]?.trim();
  const region = process.env["AWS_REGION"]?.trim();
  if (!bucket || !kmsKeyId || !region) {
    if (!loaded.config.features.visualMatching) {
      process.stdout.write(
        "media cleanup skipped (visual matching / media storage not configured)\n",
      );
      return;
    }
    throw new Error("MEDIA_BUCKET, MEDIA_KMS_KEY_ID and AWS_REGION are required");
  }
  const pool = new pg.Pool({
    connectionString: loaded.config.database.url,
    application_name: "serendipity-media-cleanup",
    max: 2,
    connectionTimeoutMillis: 3_000,
    query_timeout: 15_000,
    statement_timeout: 15_000,
    idleTimeoutMillis: 10_000,
  });
  const client = new S3Client({ region });
  const state = { stopping: false };
  const onStop = () => {
    state.stopping = true;
  };
  process.once("SIGTERM", onStop);
  process.once("SIGINT", onStop);
  try {
    const service = createMediaService({
      repository: pgMediaRepository(pool),
      storage: s3PrivateMediaStorage({ client, bucket, kmsKeyId }),
      consent: createAuthorizer({ grants: pgGrantSource(pool), audit: pgAuditSink(pool) }),
    });
    let cursor: string | null = null;
    let removed = 0;
    let pages = 0;
    do {
      const page = await service.cleanup(cursor);
      removed += page.removed;
      cursor = page.nextCursor;
      pages += 1;
    } while (!state.stopping && cursor !== null && pages < MAX_PAGES_PER_RUN);
    process.stdout.write(`media cleanup removed ${String(removed)} assets\n`);
  } finally {
    process.off("SIGTERM", onStop);
    process.off("SIGINT", onStop);
    client.destroy();
    await pool.end();
  }
}

try {
  await main();
} catch (error) {
  const { type, code } = safeError(error, false);
  process.stderr.write(`media cleanup failed: ${type}${code === undefined ? "" : ` (${code})`}\n`);
  process.exitCode = 1;
}
