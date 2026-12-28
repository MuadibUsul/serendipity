/** Scheduled account-deletion worker. Run at least once per minute. */
import { S3Client } from "@aws-sdk/client-s3";
import { formatProblems, loadConfig } from "@serendipity/config";
import { createAuthorizer } from "@serendipity/consent";
import {
  pgAuditSink,
  pgGrantSource,
  pgMediaRepository,
  pgPrivacyRepository,
} from "@serendipity/db";
import { createMediaService, s3PrivateMediaStorage } from "@serendipity/media";
import { createPrivacyService } from "@serendipity/privacy";
import pg from "pg";

import { safeError } from "./logging.js";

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
  if ((!bucket || !kmsKeyId || !region) && loaded.config.features.visualMatching) {
    throw new Error(
      "MEDIA_BUCKET, MEDIA_KMS_KEY_ID and AWS_REGION are required when FEATURE_VISUAL_MATCHING=true",
    );
  }
  const pool = new pg.Pool({
    connectionString: loaded.config.database.url,
    application_name: "serendipity-privacy-cleanup",
    max: 2,
    connectionTimeoutMillis: 3_000,
    query_timeout: 15_000,
    statement_timeout: 15_000,
    idleTimeoutMillis: 10_000,
  });
  const client = bucket && kmsKeyId && region ? new S3Client({ region }) : null;
  const state = { stopping: false };
  const onStop = () => {
    state.stopping = true;
  };
  process.once("SIGTERM", onStop);
  process.once("SIGINT", onStop);
  try {
    const repository = pgPrivacyRepository(pool);
    const media =
      client !== null && bucket && kmsKeyId
        ? createMediaService({
            repository: pgMediaRepository(pool),
            storage: s3PrivateMediaStorage({ client, bucket, kmsKeyId }),
            consent: createAuthorizer({ grants: pgGrantSource(pool), audit: pgAuditSink(pool) }),
          })
        : {
            remove: () =>
              Promise.reject(new Error("media storage is not configured for asset deletion")),
          };
    const privacy = createPrivacyService({ repository, media });
    let completed = 0;
    let failed = 0;
    for (const userId of await repository.pendingDeletionUserIds(100)) {
      if (state.stopping) break;
      try {
        const result = await privacy.processDeletion(userId);
        if (result.status === "completed") completed += 1;
      } catch {
        failed += 1;
      }
    }
    process.stdout.write(
      `privacy cleanup completed ${String(completed)}, failed ${String(failed)} requests\n`,
    );
    if (failed > 0) process.exitCode = 1;
  } finally {
    process.off("SIGTERM", onStop);
    process.off("SIGINT", onStop);
    client?.destroy();
    await pool.end();
  }
}

try {
  await main();
} catch (error) {
  const { type, code } = safeError(error, false);
  process.stderr.write(
    `privacy cleanup failed: ${type}${code === undefined ? "" : ` (${code})`}\n`,
  );
  process.exitCode = 1;
}
