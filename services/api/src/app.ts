// Nest's decorators store metadata through Reflect: load the polyfill first.
import "reflect-metadata";

import { createHash, randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";

import { NestFactory } from "@nestjs/core";
import { FastifyAdapter } from "@nestjs/platform-fastify";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { AuthService } from "@serendipity/auth";
import { DEPLOYED } from "@serendipity/config";
import type { Environment } from "@serendipity/config";
import type { PushNotifier } from "@serendipity/db/push";
import type { ProductTelemetryRepository } from "@serendipity/db/telemetry";
import type { WaitlistRepository } from "@serendipity/db/waitlist";
import { redactText } from "@serendipity/redact";
import type { FastifyRequest } from "fastify";

import { AppModule } from "./app.module.js";
import type { AdminDeps, CommercialDeps, InvitationsDeps } from "./app.module.js";
import { hasForbiddenBodyKeys } from "./body.js";
import { PROBLEM_CONTENT_TYPE, problem } from "./errors.js";
import { SafeExceptionFilter } from "./exception.filter.js";
import { Lifecycle } from "./lifecycle.js";
import { NestLogger, revealsErrorMessages } from "./logging.js";
import type { Logger } from "./logging.js";
import { UNMATCHED_ROUTE, createMetrics } from "./metrics.js";
import type { Metrics } from "./metrics.js";
import { isReady } from "./readiness.js";
import type { Readiness } from "./readiness.js";
import { DEFAULT_BODY_LIMIT_BYTES } from "./settings.js";
import { installTracing, traceOf } from "./tracing.js";

/** Routes a platform polls every few seconds: logged at debug, not info. */
const PROBE_ROUTES = new Set(["/healthz", "/readyz", "/metrics"]);

/** Maximum distinct IP keys tracked in memory by the sliding-window limiter. */
const MAX_RATE_BUCKETS = 10_000;

/** Bounded in-memory idempotency cache sized safely for a shared ~4 GB RAM VPS. */
const MAX_IDEMPOTENCY_ENTRIES = 2_000;
const IDEMPOTENCY_TTL_MS = 10 * 60 * 1_000;
const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9._:-]{8,128}$/;

/**
 * A caller's request id is kept only if it is a plain token that redaction
 * would leave alone (no phone number smuggled in); anything else gets a
 * fresh one.
 */
const REQUEST_ID = /^[A-Za-z0-9._-]{8,128}$/;

/** Syntactically valid Serendip user (`sa_...`) or agent (`sa_agent_...`) Bearer token. */
const BEARER_TOKEN_RE = /^Bearer\s+(sa_(?:agent_)?[A-Za-z0-9_-]{20,})$/i;

export function requestIdFor(request: IncomingMessage): string {
  const header = request.headers["x-request-id"];
  return typeof header === "string" && REQUEST_ID.test(header) && redactText(header) === header
    ? header
    : randomUUID();
}

export interface RateLimitOptions {
  /** 0 disables rate limiting. */
  readonly max: number;
  readonly windowMs: number;
  /** Optional override for auth/agent registration bucket (defaults to `Math.min(max, 30)`). */
  readonly authMax?: number | undefined;
}

export interface ApiOptions {
  readonly env: Environment;
  readonly logger: Logger;
  readonly readiness: Readiness;
  /** The invitation endpoints; left out, only the probes are served. */
  readonly invitations?: InvitationsDeps;
  /** Sign-in; left out, not served; `null`, answered with 503. */
  readonly auth?: AuthService | null;
  readonly commercial?: CommercialDeps;
  readonly admin?: AdminDeps;
  readonly push?: PushNotifier;
  readonly telemetry?: ProductTelemetryRepository | undefined;
  readonly waitlist?: WaitlistRepository | undefined;
  readonly corsOrigins?: readonly string[];
  readonly rateLimit?: RateLimitOptions;
  readonly bodyLimit?: number;
  readonly trustProxy?: boolean | string;
}

export interface Api {
  readonly app: NestFastifyApplication;
  readonly lifecycle: Lifecycle;
  readonly metrics: Metrics;
}

type IdempotencyRecord =
  | {
      readonly state: "inflight";
      readonly fingerprint: string;
      readonly createdAtMs: number;
    }
  | {
      readonly state: "completed";
      readonly fingerprint: string;
      readonly createdAtMs: number;
      readonly statusCode: number;
      readonly contentType: string | undefined;
      readonly cacheControl: string | undefined;
      readonly body: Buffer;
    };

function isWebhookRoute(path: string): boolean {
  return path.startsWith("/v1/payments/webhook/") || path === "/v1/identity/webhook";
}

function hashIdempotencyInputs(parts: readonly (string | Buffer)[]): string {
  const hash = createHash("sha256");
  for (const part of parts) {
    hash.update(part);
    hash.update("\0");
  }
  return hash.digest("hex");
}

function canonicalPayloadBytes(request: FastifyRequest): Buffer {
  const raw = (request as { rawBody?: Buffer | string }).rawBody;
  if (Buffer.isBuffer(raw)) return raw;
  if (typeof raw === "string") return Buffer.from(raw, "utf8");
  if (request.body === undefined || request.body === null) return Buffer.alloc(0);
  return Buffer.from(JSON.stringify(request.body), "utf8");
}

function originAllowed(origin: string, allowed: readonly string[], env: Environment): boolean {
  if (allowed.includes("*")) return !DEPLOYED.includes(env);
  if (allowed.includes(origin)) return true;
  if (!DEPLOYED.includes(env) && allowed.length === 0) {
    return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  }
  return false;
}

function checkBucket(
  buckets: Map<string, number[]>,
  key: string,
  limit: number,
  windowMs: number,
  nowMs: number,
): { allowed: true } | { allowed: false; retryAfterS: number } {
  const cutoff = nowMs - windowMs;
  const existing = buckets.get(key);
  const history = existing === undefined ? [] : existing.filter((ts) => ts > cutoff);
  if (history.length >= limit) {
    const retryAfterS = Math.max(1, Math.ceil(((history[0] ?? nowMs) + windowMs - nowMs) / 1000));
    return { allowed: false, retryAfterS };
  }
  history.push(nowMs);
  // Refresh insertion order for O(1) LRU eviction when bounded map fills up.
  if (existing !== undefined) {
    buckets.delete(key);
  } else if (buckets.size >= MAX_RATE_BUCKETS) {
    let evicted = 0;
    for (const [k, timestamps] of buckets) {
      if ((timestamps.at(-1) ?? 0) <= cutoff || evicted === 0) {
        buckets.delete(k);
        evicted += 1;
        if (evicted >= 64 && buckets.size < MAX_RATE_BUCKETS) break;
      }
      if (evicted >= 64) break;
    }
    if (buckets.size >= MAX_RATE_BUCKETS) {
      const oldest = buckets.keys().next().value;
      if (oldest !== undefined) buckets.delete(oldest);
    }
  }
  buckets.set(key, history);
  return { allowed: true };
}

/** Builds the service, initialised but not listening (tests call `app.inject`-style). */
export async function createApi({
  env,
  logger,
  readiness,
  invitations,
  auth,
  commercial,
  admin,
  push,
  telemetry,
  waitlist,
  corsOrigins = [],
  rateLimit = { max: 300, windowMs: 60_000 },
  bodyLimit = DEFAULT_BODY_LIMIT_BYTES,
  trustProxy = false,
}: ApiOptions): Promise<Api> {
  const deployed = DEPLOYED.includes(env);
  const allowHeaders = deployed
    ? "Authorization, Content-Type, X-Request-Id, Traceparent, Idempotency-Key"
    : "Authorization, Content-Type, X-Request-Id, Traceparent, Idempotency-Key, X-Dev-User-Id";
  const lifecycle = new Lifecycle();
  const metrics = createMetrics(
    env,
    async () => !lifecycle.draining && isReady(await readiness.check()),
  );
  // Fastify's own logger stays off: the hooks below log each request safely.
  const adapter = new FastifyAdapter({
    logger: false,
    genReqId: requestIdFor,
    bodyLimit,
    trustProxy,
    connectionTimeout: 15_000,
    keepAliveTimeout: 30_000,
    requestTimeout: 30_000,
  });

  const fastify = adapter.getInstance();
  installTracing(fastify);

  // Bounded LRU sliding-window rate limiter per client IP (skips health/metrics probes).
  const buckets = new Map<string, number[]>();
  // Bounded LRU store for optional POST Idempotency-Key replay & conflict checks.
  const idempotencyStore = new Map<string, IdempotencyRecord>();
  const pendingIdempotency = new WeakMap<
    FastifyRequest,
    { readonly storeKey: string; readonly fingerprint: string }
  >();

  fastify.addHook("onRequest", (request, reply, done) => {
    void reply.header("x-request-id", request.id);

    const origin = request.headers.origin;
    if (typeof origin === "string" && originAllowed(origin, corsOrigins, env)) {
      void reply.header("access-control-allow-origin", origin);
      void reply.header("vary", "Origin");
      void reply.header("access-control-allow-credentials", "true");
      void reply.header("access-control-allow-methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
      void reply.header("access-control-allow-headers", allowHeaders);
    }

    if (request.method === "OPTIONS") {
      void reply.status(204).send();
      return;
    }

    const path = request.url.split("?")[0] ?? "";
    if (rateLimit.max > 0 && !PROBE_ROUTES.has(path)) {
      const nowMs = Date.now();
      const rawAuth = request.headers.authorization;
      const bearerMatch = typeof rawAuth === "string" ? BEARER_TOKEN_RE.exec(rawAuth.trim()) : null;
      const bearerToken = bearerMatch?.[1] ?? null;

      if (bearerToken !== null) {
        const tokenHash = createHash("sha256").update(bearerToken).digest("hex").slice(0, 16);
        const tokenCheck = checkBucket(
          buckets,
          `tok:${tokenHash}`,
          rateLimit.max,
          rateLimit.windowMs,
          nowMs,
        );
        if (!tokenCheck.allowed) {
          const traceId = traceOf(request)?.traceId;
          void reply
            .status(429)
            .header("retry-after", String(tokenCheck.retryAfterS))
            .header("content-type", PROBLEM_CONTENT_TYPE)
            .send(problem("rate_limited", traceId, "Too many requests. Try again shortly."));
          return;
        }
        const outerIpCheck = checkBucket(
          buckets,
          `ip_auth:${request.ip}`,
          rateLimit.max * 10,
          rateLimit.windowMs,
          nowMs,
        );
        if (!outerIpCheck.allowed) {
          const traceId = traceOf(request)?.traceId;
          void reply
            .status(429)
            .header("retry-after", String(outerIpCheck.retryAfterS))
            .header("content-type", PROBLEM_CONTENT_TYPE)
            .send(problem("rate_limited", traceId, "Too many requests. Try again shortly."));
          return;
        }
      } else {
        const ipCheck = checkBucket(
          buckets,
          `ip:${request.ip}`,
          rateLimit.max,
          rateLimit.windowMs,
          nowMs,
        );
        if (!ipCheck.allowed) {
          const traceId = traceOf(request)?.traceId;
          void reply
            .status(429)
            .header("retry-after", String(ipCheck.retryAfterS))
            .header("content-type", PROBLEM_CONTENT_TYPE)
            .send(problem("rate_limited", traceId, "Too many requests. Try again shortly."));
          return;
        }
      }

      const isCredentialGuessingRoute =
        path === "/v1/auth/code" ||
        path === "/v1/auth/session" ||
        (request.method === "POST" && path === "/v1/agent/claim");
      const isOnboardingOrRefreshRoute =
        request.method === "POST" &&
        (path === "/v1/agent/register" ||
          path === "/v1/agent/pair/start" ||
          /^\/v1\/agent\/pair\/[^/]+\/complete$/.test(path) ||
          path === "/v1/auth/refresh");

      if (isCredentialGuessingRoute) {
        const authMax = rateLimit.authMax ?? Math.min(rateLimit.max, 30);
        const authCheck = checkBucket(
          buckets,
          `auth:${request.ip}`,
          authMax,
          rateLimit.windowMs,
          nowMs,
        );
        if (!authCheck.allowed) {
          const traceId = traceOf(request)?.traceId;
          void reply
            .status(429)
            .header("retry-after", String(authCheck.retryAfterS))
            .header("content-type", PROBLEM_CONTENT_TYPE)
            .send(
              problem(
                "rate_limited",
                traceId,
                "Too many authentication attempts. Try again shortly.",
              ),
            );
          return;
        }
      } else if (isOnboardingOrRefreshRoute) {
        const onboardMax = rateLimit.authMax ?? Math.min(rateLimit.max, 180);
        const onboardCheck = checkBucket(
          buckets,
          `onboard:${request.ip}`,
          onboardMax,
          rateLimit.windowMs,
          nowMs,
        );
        if (!onboardCheck.allowed) {
          const traceId = traceOf(request)?.traceId;
          void reply
            .status(429)
            .header("retry-after", String(onboardCheck.retryAfterS))
            .header("content-type", PROBLEM_CONTENT_TYPE)
            .send(
              problem("rate_limited", traceId, "Too many onboarding requests. Try again shortly."),
            );
          return;
        }
      }
    }

    done();
  });

  fastify.addHook("preHandler", (request, reply, done) => {
    const path = request.url.split("?")[0] ?? "";
    const traceId = traceOf(request)?.traceId;

    if (
      request.body !== undefined &&
      request.body !== null &&
      !isWebhookRoute(path) &&
      hasForbiddenBodyKeys(request.body)
    ) {
      void reply
        .status(400)
        .header("cache-control", "no-store")
        .header("content-type", PROBLEM_CONTENT_TYPE)
        .send(problem("invalid_request", traceId, "Request body contains a forbidden key."));
      return;
    }

    const rawIdemKey = request.headers["idempotency-key"];
    if (request.method === "POST" && rawIdemKey !== undefined && !isWebhookRoute(path)) {
      if (typeof rawIdemKey !== "string" || !IDEMPOTENCY_KEY_RE.test(rawIdemKey)) {
        void reply
          .status(400)
          .header("cache-control", "no-store")
          .header("content-type", PROBLEM_CONTENT_TYPE)
          .send(
            problem(
              "invalid_request",
              traceId,
              "Idempotency-Key must be 8 to 128 characters of [A-Za-z0-9._:-].",
            ),
          );
        return;
      }

      const authHeader =
        typeof request.headers.authorization === "string" ? request.headers.authorization : "";
      const devHeader =
        !deployed && typeof request.headers["x-dev-user-id"] === "string"
          ? request.headers["x-dev-user-id"]
          : "";
      const callerScope =
        authHeader !== "" || devHeader !== "" ? `${authHeader}|${devHeader}` : `ip:${request.ip}`;
      const storeKey = hashIdempotencyInputs([callerScope, rawIdemKey]);
      const fingerprint = hashIdempotencyInputs([
        request.method,
        path,
        canonicalPayloadBytes(request),
      ]);
      const nowMs = Date.now();

      const existing = idempotencyStore.get(storeKey);
      if (existing !== undefined && existing.createdAtMs + IDEMPOTENCY_TTL_MS > nowMs) {
        if (existing.fingerprint !== fingerprint) {
          void reply
            .status(409)
            .header("cache-control", "no-store")
            .header("content-type", PROBLEM_CONTENT_TYPE)
            .send(
              problem(
                "conflict",
                traceId,
                "Idempotency-Key was already used with a different request target or payload.",
              ),
            );
          return;
        }
        if (existing.state === "inflight") {
          void reply
            .status(409)
            .header("cache-control", "no-store")
            .header("content-type", PROBLEM_CONTENT_TYPE)
            .send(
              problem(
                "conflict",
                traceId,
                "A request with this Idempotency-Key is currently in progress.",
              ),
            );
          return;
        }
        void reply.header("x-idempotent-replay", "true");
        void reply.header("cache-control", existing.cacheControl ?? "no-store");
        if (existing.contentType !== undefined) {
          void reply.header("content-type", existing.contentType);
        }
        if (existing.statusCode === 204 || existing.body.length === 0) {
          void reply.status(existing.statusCode).send();
        } else {
          void reply.status(existing.statusCode).send(existing.body);
        }
        return;
      }

      if (existing !== undefined) {
        idempotencyStore.delete(storeKey);
      } else if (idempotencyStore.size >= MAX_IDEMPOTENCY_ENTRIES) {
        let evicted = 0;
        for (const [key, rec] of idempotencyStore) {
          if (rec.createdAtMs + IDEMPOTENCY_TTL_MS <= nowMs || evicted === 0) {
            idempotencyStore.delete(key);
            evicted += 1;
            if (evicted >= 32 && idempotencyStore.size < MAX_IDEMPOTENCY_ENTRIES) break;
          }
          if (evicted >= 32) break;
        }
        if (idempotencyStore.size >= MAX_IDEMPOTENCY_ENTRIES) {
          const oldest = idempotencyStore.keys().next().value;
          if (oldest !== undefined) idempotencyStore.delete(oldest);
        }
      }

      idempotencyStore.set(storeKey, {
        state: "inflight",
        fingerprint,
        createdAtMs: nowMs,
      });
      pendingIdempotency.set(request, { storeKey, fingerprint });
    }

    done();
  });

  fastify.addHook("onSend", (request, reply, payload, done) => {
    void reply.header("x-content-type-options", "nosniff");
    void reply.header("x-frame-options", "DENY");
    void reply.header("referrer-policy", "no-referrer");
    void reply.header("x-permitted-cross-domain-policies", "none");
    void reply.header("permissions-policy", "camera=(), geolocation=(), microphone=()");
    void reply.header("content-security-policy", "default-src 'none'; frame-ancestors 'none'");
    if (deployed) {
      void reply.header("strict-transport-security", "max-age=31536000; includeSubDomains");
    }

    const pending = pendingIdempotency.get(request);
    if (pending !== undefined) {
      pendingIdempotency.delete(request);
      if (
        reply.statusCode >= 200 &&
        reply.statusCode < 300 &&
        (typeof payload === "string" ||
          Buffer.isBuffer(payload) ||
          payload === null ||
          payload === undefined)
      ) {
        const rawCt = reply.getHeader("content-type");
        const rawCc = reply.getHeader("cache-control");
        const buf = Buffer.isBuffer(payload)
          ? payload
          : typeof payload === "string"
            ? Buffer.from(payload, "utf8")
            : Buffer.alloc(0);
        idempotencyStore.delete(pending.storeKey);
        idempotencyStore.set(pending.storeKey, {
          state: "completed",
          fingerprint: pending.fingerprint,
          createdAtMs: Date.now(),
          statusCode: reply.statusCode,
          contentType: typeof rawCt === "string" ? rawCt : undefined,
          cacheControl: typeof rawCc === "string" ? rawCc : undefined,
          body: buf,
        });
      } else {
        idempotencyStore.delete(pending.storeKey);
      }
    }

    done(null, payload);
  });

  // One line and one observation per request, by route template only: no
  // URL, query, headers, address or body (ADR-0005).
  fastify.addHook("onResponse", (request, reply, done) => {
    const route = request.routeOptions.url;
    metrics.observeRequest({
      method: request.method,
      route,
      status: reply.statusCode,
      seconds: reply.elapsedTime / 1000,
    });
    const trace = traceOf(request);
    const entry = {
      req_id: request.id,
      ...(trace === undefined ? {} : { trace_id: trace.traceId, span_id: trace.spanId }),
      method: request.method,
      route: route ?? UNMATCHED_ROUTE,
      status: reply.statusCode,
      duration_ms: Math.round(reply.elapsedTime * 10) / 10,
    };
    if (route !== undefined && PROBE_ROUTES.has(route)) logger.debug(entry, "request");
    else logger.info(entry, "request");
    done();
  });

  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.with({
      env,
      readiness,
      metrics,
      lifecycle,
      logger,
      ...(invitations === undefined ? {} : { invitations }),
      ...(auth === undefined ? {} : { auth }),
      ...(commercial === undefined ? {} : { commercial }),
      ...(admin === undefined ? {} : { admin }),
      ...(push === undefined ? {} : { push }),
      ...(telemetry === undefined ? {} : { telemetry }),
      ...(waitlist === undefined ? {} : { waitlist }),
    }),
    adapter,
    { logger: new NestLogger(logger), abortOnError: false, rawBody: true },
  );
  app.useGlobalFilters(new SafeExceptionFilter(logger, metrics, revealsErrorMessages(env)));
  await app.init();
  return { app, lifecycle, metrics };
}
