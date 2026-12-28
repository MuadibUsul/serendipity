import { writeFile } from "node:fs/promises";

import { DEPLOYED, formatProblems, loadConfig } from "@serendipity/config";
import { pgCheckinRepository } from "@serendipity/db/checkins";
import { pgInvitationRepository } from "@serendipity/db/invitations";
import { pgPaymentRepository } from "@serendipity/db/payments";
import { pgPrivacyRepository } from "@serendipity/db/privacy";
import {
  createHttpPushNotifier,
  createNoopPushNotifier,
  isExpoPushEndpoint,
  pgPushTokenLookup,
} from "@serendipity/db/push";
import { pgProductTelemetryRepository } from "@serendipity/db/telemetry";
import { redactFields, redactText } from "@serendipity/redact";
import pg from "pg";
import { pino } from "pino";
import type { LogFn } from "pino";

import { pgMatchingStore } from "./matching-pipeline.js";
import { startWorkerLoop } from "./scheduler.js";

const SHUTDOWN_TIMEOUT_MS = 10_000;
const HEARTBEAT_PATH = process.env["WORKER_HEARTBEAT_FILE"] ?? "/tmp/serendipity-worker.heartbeat";
const SAFE_WORD = /^[A-Za-z0-9_]{1,64}$/;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0"]);

function parseWorkerPushConfig(deployed: boolean): { endpoint: string; apiKey: string } | null {
  const endpoint = process.env["PUSH_WEBHOOK_URL"]?.trim() ?? "";
  const rawKey = process.env["PUSH_WEBHOOK_KEY"]?.trim() ?? "";
  const expoToken = process.env["EXPO_ACCESS_TOKEN"]?.trim() ?? "";
  if (endpoint === "" && rawKey === "") return null;
  if (endpoint === "") {
    process.stderr.write(
      "invalid configuration:\n  PUSH_WEBHOOK_URL: is required when PUSH_WEBHOOK_KEY is set\n",
    );
    process.exit(1);
  }
  const expo = isExpoPushEndpoint(endpoint);
  const apiKey = rawKey !== "" ? rawKey : expo ? expoToken : "";
  if (!expo && apiKey === "") {
    process.stderr.write(
      "invalid configuration:\n  PUSH_WEBHOOK_URL / PUSH_WEBHOOK_KEY: both must be set together\n",
    );
    process.exit(1);
  }
  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    process.stderr.write(
      "invalid configuration:\n  PUSH_WEBHOOK_URL: must be a valid http:// or https:// URL\n",
    );
    process.exit(1);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    process.stderr.write("invalid configuration:\n  PUSH_WEBHOOK_URL: must use http or https\n");
    process.exit(1);
  }
  if (deployed) {
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol !== "https:" || LOCAL_HOSTS.has(host) || host.endsWith(".local")) {
      process.stderr.write(
        "invalid configuration:\n  PUSH_WEBHOOK_URL: deployed environments require a non-local https:// URL\n",
      );
      process.exit(1);
    }
  }
  return { endpoint, apiKey };
}

function safeWorkerError(error: unknown, withMessage: boolean) {
  if (!(error instanceof Error)) return { type: typeof error };
  const code = "code" in error && typeof error.code === "string" ? error.code : undefined;
  return {
    type: SAFE_WORD.test(error.name) ? error.name : "Error",
    ...(code !== undefined && SAFE_WORD.test(code) ? { code } : {}),
    ...(withMessage ? { message: redactText(error.message) } : {}),
  };
}

function touchHeartbeat(): void {
  void writeFile(HEARTBEAT_PATH, `${String(Date.now())}\n`, "utf8").catch(() => undefined);
}

function main(): void {
  const loaded = loadConfig(process.env);
  if (!loaded.ok) {
    process.stderr.write(`${formatProblems(loaded.problems)}\n`);
    process.exit(1);
  }
  const config = loaded.config;
  const deployed = DEPLOYED.includes(config.env);
  const withMessages = !deployed;

  const pushConfig = parseWorkerPushConfig(deployed);
  const intervalRaw = process.env["WORKER_INTERVAL_MS"];
  const intervalParsed =
    intervalRaw === undefined || intervalRaw === "" ? 30_000 : Number(intervalRaw);
  if (!Number.isInteger(intervalParsed) || intervalParsed < 1_000 || intervalParsed > 3_600_000) {
    process.stderr.write(
      `invalid configuration:\n  WORKER_INTERVAL_MS: must be a whole number from 1000 to 3600000\n`,
    );
    process.exit(1);
  }
  const intervalMs = intervalParsed;

  const poolMaxRaw = process.env["DB_POOL_MAX"];
  const poolMaxParsed = poolMaxRaw === undefined || poolMaxRaw === "" ? 3 : Number(poolMaxRaw);
  if (!Number.isInteger(poolMaxParsed) || poolMaxParsed < 1 || poolMaxParsed > 20) {
    process.stderr.write(
      `invalid configuration:\n  DB_POOL_MAX: must be a whole number from 1 to 20\n`,
    );
    process.exit(1);
  }

  const logger = pino({
    level: config.logLevel,
    base: { service: "worker" },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: {
      level: (label: string) => ({ level: label }),
      log: (fields) => redactFields(fields),
    },
    hooks: {
      logMethod(args, method) {
        const safe = args.map((arg: unknown) => (typeof arg === "string" ? redactText(arg) : arg));
        method.apply(this, safe as Parameters<LogFn>);
      },
    },
  });

  const pool = new pg.Pool({
    connectionString: config.database.url,
    application_name: "serendipity-worker",
    max: poolMaxParsed,
    connectionTimeoutMillis: 3_000,
    query_timeout: 10_000,
    statement_timeout: 10_000,
    idleTimeoutMillis: 30_000,
    maxUses: 7_500,
  });
  pool.on("error", (error) => {
    logger.warn(
      { err: safeWorkerError(error, withMessages) },
      "worker idle database connection error",
    );
  });

  const privacyRepo = pgPrivacyRepository(pool);
  const cleanupDeletions = async (): Promise<number> => {
    let completed = 0;
    for (const userId of await privacyRepo.pendingDeletionUserIds(25)) {
      const photos = await privacyRepo.photoIdsForDeletion(userId);
      if (photos.length > 0) {
        // Media-bearing accounts wait for the S3-configured privacy-cleanup job.
        continue;
      }
      if (!(await privacyRepo.claimDeletion(userId))) continue;
      try {
        const receipt = await privacyRepo.finalizeDeletion(userId);
        if (receipt.status === "completed") completed += 1;
      } catch (error) {
        await privacyRepo.failDeletion(userId, "database").catch(() => undefined);
        logger.warn(
          { err: safeWorkerError(error, withMessages) },
          "worker account deletion failed",
        );
      }
    }
    return completed;
  };

  const pushLookup = pgPushTokenLookup(pool);
  const pushNotifier =
    pushConfig !== null
      ? createHttpPushNotifier({
          endpoint: pushConfig.endpoint,
          apiKey: pushConfig.apiKey,
          lookup: pushLookup,
          onError: (error) => {
            logger.warn(
              { err: safeWorkerError(error, withMessages) },
              "worker push notification failed",
            );
          },
        })
      : createNoopPushNotifier({ lookup: pushLookup });

  touchHeartbeat();

  const loop = startWorkerLoop(
    {
      invitations: pgInvitationRepository(pool),
      payments: pgPaymentRepository(pool),
      checkins: pgCheckinRepository(pool),
      matchingStore: pgMatchingStore(pool, {
        allowFakeIdentity: !deployed,
        requireKyc: config.features.requireKyc,
      }),
      matchingOptions: {
        paidBooking: config.features.paidBooking,
        a2aNegotiationEnabled: config.features.a2aNegotiation,
        pushNotifier,
        telemetry: pgProductTelemetryRepository(pool, {
          onError: (error) => {
            logger.warn(
              { err: safeWorkerError(error, withMessages) },
              "worker product telemetry write failed",
            );
          },
        }),
      },
      cleanupDeletions,
      onTick: (summary) => {
        touchHeartbeat();
        logger.info({ ...summary }, "worker cycle completed");
      },
      onError: (error, step) => {
        touchHeartbeat();
        logger.error(
          { ...(step === undefined ? {} : { step }), err: safeWorkerError(error, withMessages) },
          "worker cycle step failed",
        );
      },
    },
    intervalMs,
  );

  logger.info(
    { env: config.env, interval_ms: intervalMs, pool_max: poolMaxParsed },
    "worker started",
  );

  let shuttingDown = false;
  const shutdown = (signal: NodeJS.Signals): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, "worker shutting down");
    setTimeout(() => {
      logger.error("worker shutdown timed out");
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS).unref();
    void loop
      .stop()
      .then(() => pool.end())
      .then(() => {
        logger.info("worker stopped");
        process.exit(0);
      })
      .catch((error: unknown) => {
        logger.error({ err: safeWorkerError(error, withMessages) }, "worker shutdown failed");
        process.exit(1);
      });
  };

  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}

try {
  main();
} catch (error) {
  const { type, code } = safeWorkerError(error, false);
  process.stderr.write(
    `worker failed to start: ${type}${code === undefined ? "" : ` (${code})`}\n`,
  );
  process.exit(1);
}
