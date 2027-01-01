// The API process: refuses to start unless @serendipity/config accepts its
// configuration, serves until SIGTERM or SIGINT, then drains and stops.
import "reflect-metadata";

import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { DeleteObjectCommand, S3Client } from "@aws-sdk/client-s3";
import {
  createLocalInterviewProvider,
  createOpenAICompatibleInterviewProvider,
} from "@serendipity/ai-adapters";
import type { InterviewProvider } from "@serendipity/ai-adapters";
import {
  DEV_CODE,
  createAuthService,
  createFakeSms,
  createHasher,
  createHttpSmsProvider,
} from "@serendipity/auth";
import type { AuthService, SmsProvider } from "@serendipity/auth";
import { DEPLOYED, formatProblems } from "@serendipity/config";
import type { Environment } from "@serendipity/config";
import { pgAccountRepository } from "@serendipity/db/account";
import { pgAdminRepository } from "@serendipity/db/admin";
import { pgAgentOnboardingCodeRepository } from "@serendipity/db/agent-codes";
import { pgAuthRepository } from "@serendipity/db/auth";
import { pgCheckinRepository } from "@serendipity/db/checkins";
import { pgConsentAdminRepository } from "@serendipity/db/consent-admin";
import { pgFeedbackRepository } from "@serendipity/db/feedback";
import { pgHomeRepository } from "@serendipity/db/home";
import { pgAttestationStore } from "@serendipity/db/identity";
import { pgInterviewRepository } from "@serendipity/db/interview";
import { pgInvitationRepository } from "@serendipity/db/invitations";
import { pgMediaRepository } from "@serendipity/db/media";
import { pgAgentMemoryRepository } from "@serendipity/db/memory";
import { knownMigrations } from "@serendipity/db/migration-status";
import { pgPaymentRepository } from "@serendipity/db/payments";
import { pgPrivacyRepository } from "@serendipity/db/privacy";
import { pgProfileRepository } from "@serendipity/db/profile";
import {
  createHttpPushNotifier,
  createNoopPushNotifier,
  pgPushTokenLookup,
} from "@serendipity/db/push";
import type { PushNotifier } from "@serendipity/db/push";
import { pgRelationshipRepository } from "@serendipity/db/relationships";
import { pgRevealRepository } from "@serendipity/db/reveal";
import { pgSafetyRepository } from "@serendipity/db/safety";
import { pgProductTelemetryRepository } from "@serendipity/db/telemetry";
import { pgWaitlistRepository } from "@serendipity/db/waitlist";
import {
  createFakeIdentityProvider,
  createHttpIdentityProvider,
  createIdentityService,
} from "@serendipity/identity";
import type { FakeIdentityProvider, IdentityProvider } from "@serendipity/identity";
import { createHttpPaymentProvider, createSandboxPaymentProvider } from "@serendipity/payments";
import type { PaymentProvider, SandboxPaymentProvider } from "@serendipity/payments";
import { createPrivacyService } from "@serendipity/privacy";
import pg from "pg";

import { createApi } from "./app.js";
import { sessionCallers } from "./callers.js";
import { ApiError } from "./errors.js";
import { createLogger, revealsErrorMessages, safeError } from "./logging.js";
import type { Logger } from "./logging.js";
import type { Metrics } from "./metrics.js";
import { databaseReadiness } from "./readiness.js";
import { loadApiSettings } from "./settings.js";
import type { ApiSettings } from "./settings.js";

/**
 * infra/migrations: three levels up from this file, both in the repository
 * (services/api/src/main.ts) and in the image (services/api/dist/main.js).
 */
const MIGRATIONS_DIR = fileURLToPath(new URL("../../../infra/migrations", import.meta.url));

/** After this long past the drain delay, a shutdown that has not finished exits anyway. */
const SHUTDOWN_TIMEOUT_MS = 10_000;

function unconfiguredSmsProvider(): SmsProvider {
  return {
    name: "unconfigured",
    sendCode: () => Promise.reject(new ApiError("unavailable", "Sign-in is not available yet.")),
  };
}

function signIn(settings: ApiSettings, pool: pg.Pool): AuthService {
  const { app: config, authSecret, providers } = settings;
  if (providers.sms !== null) {
    return createAuthService({
      repository: pgAuthRepository(pool),
      sms: createHttpSmsProvider(providers.sms),
      hasher: createHasher(authSecret),
    });
  }
  if (config.env !== "dev" && config.env !== "test") {
    return createAuthService({
      repository: pgAuthRepository(pool),
      sms: unconfiguredSmsProvider(),
      hasher: createHasher(authSecret),
    });
  }
  return createAuthService({
    repository: pgAuthRepository(pool),
    sms: createFakeSms(),
    hasher: createHasher(authSecret),
    codes: () => DEV_CODE,
  });
}

function unconfiguredIdentityProvider(): IdentityProvider {
  return {
    name: "unconfigured",
    start: () =>
      Promise.reject(
        new ApiError("unavailable", "Identity verification provider is not configured."),
      ),
    result: () =>
      Promise.reject(
        new ApiError("unavailable", "Identity verification provider is not configured."),
      ),
    parseCallback: () => {
      throw new ApiError("unavailable", "Identity verification provider is not configured.");
    },
  };
}

function buildIdentity(
  env: Environment,
  settings: ApiSettings,
): { provider: IdentityProvider; sandbox: FakeIdentityProvider | null } {
  if (settings.providers.identity !== null) {
    return {
      provider: createHttpIdentityProvider({
        ...settings.providers.identity,
        callbackSecret: settings.providers.identity.webhookSecret,
      }),
      sandbox: null,
    };
  }
  if (!DEPLOYED.includes(env)) {
    const fake = createFakeIdentityProvider({ env, secret: settings.authSecret });
    return { provider: fake, sandbox: fake };
  }
  return { provider: unconfiguredIdentityProvider(), sandbox: null };
}

function unconfiguredPaymentProvider(): PaymentProvider {
  return {
    name: "unconfigured",
    createOrder: () =>
      Promise.reject(new ApiError("unavailable", "Payment provider is not configured.")),
    queryOrder: () =>
      Promise.reject(new ApiError("unavailable", "Payment provider is not configured.")),
    requestRefund: () =>
      Promise.reject(new ApiError("unavailable", "Payment provider is not configured.")),
    parseWebhook: () => {
      throw new ApiError("unavailable", "Payment provider is not configured.");
    },
  };
}

function buildPayment(
  env: Environment,
  settings: ApiSettings,
): { provider: PaymentProvider; sandbox: SandboxPaymentProvider | null } {
  if (settings.providers.payment !== null) {
    return { provider: createHttpPaymentProvider(settings.providers.payment), sandbox: null };
  }
  if (!DEPLOYED.includes(env)) {
    const sandbox = createSandboxPaymentProvider({ env, secret: settings.authSecret });
    return { provider: sandbox, sandbox };
  }
  return { provider: unconfiguredPaymentProvider(), sandbox: null };
}

function unconfiguredInterviewProvider(): InterviewProvider {
  return {
    name: "unconfigured",
    startSession: () =>
      Promise.reject(new ApiError("unavailable", "AI interview provider is not configured.")),
    reply: () =>
      Promise.reject(new ApiError("unavailable", "AI interview provider is not configured.")),
    createVoiceSession: () =>
      Promise.resolve({
        supported: false,
        provider: "unconfigured",
        sessionToken: null,
        wsUrl: null,
        model: null,
        fallbackReason: "AI interview provider is not configured.",
      }),
  };
}

function buildInterviewer(env: Environment, settings: ApiSettings): InterviewProvider {
  if (settings.providers.ai !== null) {
    return createOpenAICompatibleInterviewProvider(settings.providers.ai);
  }
  if (!DEPLOYED.includes(env)) {
    return createLocalInterviewProvider();
  }
  return unconfiguredInterviewProvider();
}

function buildPushNotifier(
  settings: ApiSettings,
  pool: pg.Pool,
  logger: Logger,
  withMessages: boolean,
  getMetrics: () => Metrics | null,
): PushNotifier {
  const lookup = pgPushTokenLookup(pool);
  const onOutcome: (
    kind: Parameters<Metrics["observePushNotification"]>[0],
    outcome: Parameters<Metrics["observePushNotification"]>[1],
    count: number,
  ) => void = (kind, outcome, count) => {
    getMetrics()?.observePushNotification(kind, outcome, count);
  };
  if (settings.providers.push !== null) {
    return createHttpPushNotifier({
      endpoint: settings.providers.push.endpoint,
      apiKey: settings.providers.push.apiKey,
      lookup,
      onOutcome,
      onError: (error) => {
        logger.warn({ err: safeError(error, withMessages) }, "push notification dispatch failed");
      },
    });
  }
  return createNoopPushNotifier({ lookup, onOutcome });
}

function buildPrivacyService(pool: pg.Pool) {
  const repository = pgPrivacyRepository(pool);
  const bucket = process.env["MEDIA_BUCKET"];
  const kmsKeyId = process.env["MEDIA_KMS_KEY_ID"];
  const region = process.env["AWS_REGION"];

  if (bucket && kmsKeyId && region) {
    const client = new S3Client({ region });
    const mediaRepo = pgMediaRepository(pool);
    return {
      service: createPrivacyService({
        repository,
        media: {
          async remove(ownerUserId, assetId) {
            const asset = await mediaRepo.find(assetId);
            if (asset?.ownerUserId !== ownerUserId || asset.status === "deleted") {
              throw new Error("media asset not found");
            }
            for (const key of await mediaRepo.derivativeKeys(asset.id)) {
              await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
            }
            await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: asset.objectKey }));
            await mediaRepo.finishDeletion(asset.id);
          },
        },
      }),
      dispose: () => {
        client.destroy();
      },
    };
  }

  return {
    service: createPrivacyService({
      repository,
      media: {
        remove: () =>
          Promise.reject(new Error("media storage is not configured for asset deletion")),
      },
    }),
    dispose: () => undefined,
  };
}

async function main(): Promise<void> {
  const loaded = loadApiSettings(process.env);
  if (!loaded.ok) {
    process.stderr.write(`${formatProblems(loaded.problems)}\n`);
    process.exit(1);
  }
  const { settings } = loaded;
  const { app: config, port, host, shutdownDelayMs, authSecret, corsOrigins } = settings;
  const logger = createLogger(config.logLevel);
  const withMessages = revealsErrorMessages(config.env);

  const known = await knownMigrations(MIGRATIONS_DIR);
  if (known.length === 0) throw new Error(`no migrations in ${MIGRATIONS_DIR}`);

  const pool = new pg.Pool({
    connectionString: config.database.url,
    application_name: "serendipity-api",
    max: settings.dbPoolMax,
    connectionTimeoutMillis: 3_000,
    query_timeout: 5_000,
    statement_timeout: 5_000,
    idleTimeoutMillis: 30_000,
    maxUses: 7_500,
  });
  pool.on("error", (error) => {
    logger.warn({ err: safeError(error, withMessages) }, "idle database connection failed");
  });

  const readiness = databaseReadiness(pool, known, (check, error) => {
    logger.debug({ check, err: safeError(error, withMessages) }, "readiness check failed");
  });
  const auth = signIn(settings, pool);
  const callers = sessionCallers(config.env, auth);
  const { provider: identityProvider, sandbox: identitySandbox } = buildIdentity(
    config.env,
    settings,
  );
  const identityService = createIdentityService({
    provider: identityProvider,
    store: pgAttestationStore(pool),
  });
  const { provider: paymentProvider, sandbox: paymentSandbox } = buildPayment(config.env, settings);
  const consents = pgConsentAdminRepository(pool);
  const privacy = buildPrivacyService(pool);
  const metricsRef: { current: Metrics | null } = { current: null };
  const push = buildPushNotifier(settings, pool, logger, withMessages, () => metricsRef.current);
  const telemetry = pgProductTelemetryRepository(pool, {
    onError: (error) => {
      logger.warn({ err: safeError(error, withMessages) }, "product telemetry write failed");
    },
  });

  const api = await createApi({
    env: config.env,
    logger,
    readiness,
    auth,
    push,
    telemetry,
    waitlist: pgWaitlistRepository(pool),
    corsOrigins,
    rateLimit: { max: settings.rateLimitMax, windowMs: settings.rateLimitWindowMs },
    bodyLimit: settings.bodyLimitBytes,
    trustProxy: settings.trustProxy,
    admin: {
      repository: pgAdminRepository(pool),
      callers,
      adminUserIds: settings.adminUserIds,
      operatorTokens: settings.adminOperatorTokens,
      paymentProvider,
    },
    invitations: {
      repository: pgInvitationRepository(pool),
      account: pgAccountRepository(pool),
      feedback: pgFeedbackRepository(pool),
      relationships: pgRelationshipRepository(pool),
      reveal: pgRevealRepository(pool),
      safety: pgSafetyRepository(pool),
      callers,
    },
    commercial: {
      env: config.env,
      callers,
      home: pgHomeRepository(pool, {
        identityProvider: identityProvider.name,
        requireRealPerson: true,
        requireKyc: config.features.requireKyc,
      }),
      profile: {
        repository: pgProfileRepository(pool),
        interviews: pgInterviewRepository(pool),
        ai: buildInterviewer(config.env, settings),
        consents,
        memory: pgAgentMemoryRepository(pool),
        codes: pgAgentOnboardingCodeRepository(pool),
        reviewDemoClaimCode: settings.appReviewDemoClaimCode,
      },
      identity: {
        service: identityService,
        sandbox: identitySandbox,
      },
      privacy: {
        service: privacy.service,
        consents,
      },
      payments: {
        repository: pgPaymentRepository(pool),
        provider: paymentProvider,
        sandbox: paymentSandbox,
        paidBookingEnabled: config.features.paidBooking,
      },
      checkins: {
        repository: pgCheckinRepository(pool),
        secret: authSecret,
      },
    },
  });
  metricsRef.current = api.metrics;
  await api.app.listen({ port, host });
  const address = api.app.getHttpAdapter().getInstance().addresses()[0];
  logger.info(
    { env: config.env, host, port: address?.port ?? port, migrations: known.length },
    "listening",
  );

  let shuttingDown = false;
  const stop = (signal: NodeJS.Signals): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal, drain_ms: shutdownDelayMs }, "shutting down");
    api.lifecycle.drain();
    setTimeout(() => {
      logger.error("shutdown timed out");
      process.exit(1);
    }, shutdownDelayMs + SHUTDOWN_TIMEOUT_MS).unref();
    void (async () => {
      await sleep(shutdownDelayMs);
      await api.app.close();
      privacy.dispose();
      await pool.end();
      logger.info("stopped");
      process.exit(0);
    })().catch((error: unknown) => {
      logger.error({ err: safeError(error, withMessages) }, "shutdown failed");
      process.exit(1);
    });
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}

try {
  await main();
} catch (error) {
  const { type, code } = safeError(error, false);
  process.stderr.write(`failed to start: ${type}${code === undefined ? "" : ` (${code})`}\n`);
  process.exit(1);
}
