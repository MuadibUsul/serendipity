import { afterEach, describe, expect, it } from "vitest";

import { createApi } from "./app.js";
import type { Api } from "./app.js";
import { ApiError } from "./errors.js";
import type { Readiness, ReadinessResult } from "./readiness.js";
import { READY, captureLogs, fixedReadiness, testApi } from "./test-support.js";
import type { LogLine } from "./test-support.js";

let running: (Api & { lines: LogLine[]; text: () => string }) | undefined;

async function start(readiness: Readiness, env?: "test" | "prod") {
  running = await testApi(readiness, env);
  return running;
}

afterEach(async () => {
  await running?.app.close();
  running = undefined;
});

const requestLines = (lines: LogLine[]) => lines.filter((line) => line["msg"] === "request");

describe("GET /healthz (liveness)", () => {
  it("answers 200 without asking the database", async () => {
    const readiness = fixedReadiness(READY);
    const { app } = await start(readiness);
    const response = await app.inject({ method: "GET", url: "/healthz" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok" });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(readiness.calls).toBe(0);
  });
});

describe("GET /readyz (readiness)", () => {
  const cases: [string, ReadinessResult, number][] = [
    ["ready", READY, 200],
    [
      "database unreachable",
      {
        checks: { database: "unreachable", migrations: "unchecked" },
        pendingMigrations: 0,
        newerMigrations: 0,
      },
      503,
    ],
    [
      "migrations behind",
      {
        checks: { database: "ok", migrations: "behind" },
        pendingMigrations: 2,
        newerMigrations: 0,
      },
      503,
    ],
    [
      "migrations unchecked",
      {
        checks: { database: "ok", migrations: "unchecked" },
        pendingMigrations: 0,
        newerMigrations: 0,
      },
      503,
    ],
    [
      "a newer build migrated first",
      {
        checks: { database: "ok", migrations: "current" },
        pendingMigrations: 0,
        newerMigrations: 1,
      },
      200,
    ],
  ];

  it.each(cases)("%s → %i", async (_name, result, status) => {
    const { app } = await start(fixedReadiness(result));
    const response = await app.inject({ method: "GET", url: "/readyz" });
    const metrics = (await app.inject({ method: "GET", url: "/metrics" })).body;
    expect(metrics).toContain(`serendipity_ready ${status === 200 ? "1" : "0"}`);
    expect(response.statusCode).toBe(status);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.json()).toEqual({
      status: status === 200 ? "ready" : "not_ready",
      checks: { process: "running", ...result.checks },
      migrations: { pending: result.pendingMigrations, newer: result.newerMigrations },
    });
  });

  it("answers 503 once the process drains, without asking the database; liveness stays 200", async () => {
    const readiness = fixedReadiness(READY);
    const { app, lifecycle } = await start(readiness);
    expect((await app.inject({ method: "GET", url: "/readyz" })).statusCode).toBe(200);

    lifecycle.drain();
    const response = await app.inject({ method: "GET", url: "/readyz" });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({
      status: "not_ready",
      checks: { process: "draining", database: "unchecked", migrations: "unchecked" },
    });
    expect(readiness.calls).toBe(1);
    expect((await app.inject({ method: "GET", url: "/healthz" })).statusCode).toBe(200);
  });

  it("logs a change of readiness once, not on every probe", async () => {
    const { app, lifecycle, lines } = await start(fixedReadiness(READY));
    for (let i = 0; i < 3; i += 1) await app.inject({ method: "GET", url: "/readyz" });
    lifecycle.drain();
    for (let i = 0; i < 3; i += 1) await app.inject({ method: "GET", url: "/readyz" });
    const changes = lines.filter((line) => line["msg"] === "ready" || line["msg"] === "not ready");
    expect(changes.map((line) => [line["level"], line["msg"]])).toEqual([
      ["info", "ready"],
      ["warn", "not ready"],
    ]);
  });
});

describe("GET /metrics", () => {
  it("exposes Prometheus text, counting requests by route template and status", async () => {
    const { app } = await start(fixedReadiness(READY));
    await app.inject({ method: "GET", url: "/healthz" });
    await app.inject({ method: "GET", url: "/healthz" });
    const response = await app.inject({ method: "GET", url: "/metrics" });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toMatch(/^text\/plain; version=0\.0\.4/);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toContain(
      'serendipity_http_requests_total{method="GET",route="/healthz",status="200"} 2',
    );
    expect(response.body).toContain("serendipity_http_request_duration_seconds_bucket{");
    expect(response.body).toContain('serendipity_api_info{env="test"} 1');
    expect(response.body).toContain("process_cpu_seconds_total");
  });

  it("reports readiness at each scrape, 0 once draining, and starts the bug counter at 0", async () => {
    const readiness = fixedReadiness(READY);
    const { app, lifecycle } = await start(readiness);
    const first = (await app.inject({ method: "GET", url: "/metrics" })).body;
    expect(first).toContain("serendipity_ready 1");
    expect(first).toContain("serendipity_unhandled_errors_total 0");
    expect(readiness.calls).toBe(1);

    lifecycle.drain();
    expect((await app.inject({ method: "GET", url: "/metrics" })).body).toContain(
      "serendipity_ready 0",
    );
  });

  it("labels a request that matched no route 'unmatched', never by its path", async () => {
    const { app } = await start(fixedReadiness(READY));
    const notFound = await app.inject({ method: "GET", url: "/users/alice@example.com/photos" });
    expect(notFound.statusCode).toBe(404);
    const metrics = (await app.inject({ method: "GET", url: "/metrics" })).body;
    expect(metrics).toContain(
      'serendipity_http_requests_total{method="GET",route="unmatched",status="404"} 1',
    );
    expect(metrics).not.toContain("alice");
  });
});

describe("request logs", () => {
  it("record method, route template, status and request id, and no personal data", async () => {
    const { app, lines, text } = await start(fixedReadiness(READY));
    await app.inject({
      method: "GET",
      url: "/healthz?email=alice@example.com&phone=13800000000",
      headers: {
        authorization: "Bearer secret-token-123",
        cookie: "session=cookie-value-456",
        "x-forwarded-for": "203.0.113.9",
        "user-agent": "AliceDevice/1.0",
      },
    });
    await app.inject({ method: "GET", url: "/users/alice@example.com" });

    const [probe, unmatched] = requestLines(lines);
    expect(probe).toMatchObject({ level: "debug", method: "GET", route: "/healthz", status: 200 });
    expect(typeof probe?.["req_id"]).toBe("string");
    expect(typeof probe?.["duration_ms"]).toBe("number");
    expect(unmatched).toMatchObject({ level: "info", route: "unmatched", status: 404 });

    for (const secret of [
      "alice",
      "13800000000",
      "secret-token-123",
      "cookie-value-456",
      "203.0.113.9",
      "AliceDevice",
    ]) {
      expect(text()).not.toContain(secret);
    }
  });

  it("keep a caller's plain request id and replace anything else", async () => {
    const { app, lines } = await start(fixedReadiness(READY));
    const kept = await app.inject({
      method: "GET",
      url: "/healthz",
      headers: { "x-request-id": "trace-abc-12345" },
    });
    expect(kept.headers["x-request-id"]).toBe("trace-abc-12345");

    const smuggled = await app.inject({
      method: "GET",
      url: "/healthz",
      headers: { "x-request-id": "call-13800138000" },
    });
    expect(smuggled.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);

    const replaced = await app.inject({
      method: "GET",
      url: "/healthz",
      headers: { "x-request-id": "alice@example.com\nforged log line" },
    });
    expect(replaced.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(requestLines(lines).map((line) => line["req_id"])).toEqual([
      "trace-abc-12345",
      smuggled.headers["x-request-id"],
      replaced.headers["x-request-id"],
    ]);
  });
});

describe("errors", () => {
  const failing: Readiness = {
    check: () =>
      Promise.reject(
        Object.assign(new Error("Key (email)=(alice@example.com) already exists"), {
          code: "23505",
        }),
      ),
  };

  it("answer a bug with a bare 500 problem; where real data lives, log only its type and code", async () => {
    const { app, lines, text } = await start(failing, "prod");
    const response = await app.inject({ method: "GET", url: "/readyz" });
    expect(response.statusCode).toBe(500);
    expect(response.headers["content-type"]).toMatch(/^application\/problem\+json/);
    const traceId = response.headers["x-trace-id"];
    expect(response.json()).toEqual({
      type: "about:blank",
      title: "Internal error",
      status: 500,
      code: "internal",
      trace_id: traceId,
    });
    const logged = lines.find((line) => line["msg"] === "unhandled error");
    expect(logged).toMatchObject({
      route: "/readyz",
      trace_id: traceId,
      err: { type: "Error", code: "23505" },
    });
    expect(text()).not.toContain("alice");
    const metrics = (await app.inject({ method: "GET", url: "/metrics" })).body;
    expect(metrics).toContain("serendipity_unhandled_errors_total 1");
  });

  it("log a bug's message in test, still redacted, and never send it", async () => {
    const { app, lines } = await start(failing, "test");
    const response = await app.inject({ method: "GET", url: "/readyz" });
    expect(response.body).not.toContain("alice");
    expect(response.body).not.toContain("Key (email)");
    const logged = lines.find((line) => line["msg"] === "unhandled error");
    expect(logged).toMatchObject({
      err: { message: "Key (email)=([redacted]) already exists" },
    });
  });

  it("answer an ApiError with its code and client-facing detail", async () => {
    const unavailable: Readiness = {
      check: () =>
        Promise.reject(
          new ApiError("unavailable", "Try again in a minute.", {
            cause: new Error("connect ECONNREFUSED 10.0.0.7:5432"),
          }),
        ),
    };
    const { app, lines, text } = await start(unavailable, "prod");
    const response = await app.inject({ method: "GET", url: "/readyz" });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({
      code: "unavailable",
      title: "Temporarily unavailable",
      detail: "Try again in a minute.",
    });
    expect(lines.find((line) => line["msg"] === "request failed")).toMatchObject({
      code: "unavailable",
      err: { type: "Error" },
    });
    expect(text()).not.toContain("10.0.0.7");
    expect(lines.some((line) => line["msg"] === "unhandled error")).toBe(false);
  });

  it("do not log client errors", async () => {
    const forbidden: Readiness = { check: () => Promise.reject(new ApiError("forbidden")) };
    const { app, lines } = await start(forbidden);
    const response = await app.inject({ method: "GET", url: "/readyz" });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ code: "forbidden", title: "Not allowed" });
    expect(response.json()).not.toHaveProperty("detail");
    expect(lines.some((line) => line["level"] === "error" || line["level"] === "warn")).toBe(false);
  });

  it("answer routing errors as problems without echoing the path", async () => {
    const { app, lines } = await start(fixedReadiness(READY));
    const response = await app.inject({ method: "POST", url: "/users/alice@example.com" });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ code: "not_found", status: 404 });
    expect(response.body).not.toContain("alice");
    expect(lines.some((line) => line["msg"] === "unhandled error")).toBe(false);
  });
});

describe("tracing", () => {
  it("continues a caller's trace across the response, the request line and the logs", async () => {
    const { app, lines } = await start(fixedReadiness(READY));
    const traceparent = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
    const response = await app.inject({ method: "GET", url: "/readyz", headers: { traceparent } });
    expect(response.headers["x-trace-id"]).toBe("4bf92f3577b34da6a3ce929d0e0e4736");
    const ready = lines.find((line) => line["msg"] === "ready");
    const request = requestLines(lines)[0];
    expect(ready?.["trace_id"]).toBe("4bf92f3577b34da6a3ce929d0e0e4736");
    expect(request?.["trace_id"]).toBe("4bf92f3577b34da6a3ce929d0e0e4736");
    expect(request?.["span_id"]).toBe(ready?.["span_id"]);
  });

  it("starts a new trace for each request without one", async () => {
    const { app } = await start(fixedReadiness(READY));
    const a = await app.inject({ method: "GET", url: "/healthz" });
    const b = await app.inject({
      method: "GET",
      url: "/healthz",
      headers: { traceparent: "garbage" },
    });
    expect(a.headers["x-trace-id"]).toMatch(/^[0-9a-f]{32}$/);
    expect(b.headers["x-trace-id"]).toMatch(/^[0-9a-f]{32}$/);
    expect(a.headers["x-trace-id"]).not.toBe(b.headers["x-trace-id"]);
  });
});

describe("commercial hardening", () => {
  it("sets security headers, handles CORS preflight, and enforces rate limit with probes exempt", async () => {
    const logs = captureLogs();
    running = {
      ...(await createApi({
        env: "prod",
        logger: logs.logger,
        readiness: fixedReadiness(READY),
        corsOrigins: ["https://app.serendipity.example"],
        rateLimit: { max: 2, windowMs: 60_000 },
      })),
      ...logs,
    };

    const preflight = await running.app.inject({
      method: "OPTIONS",
      url: "/v1/home",
      headers: { origin: "https://app.serendipity.example" },
    });
    expect(preflight.statusCode).toBe(204);
    expect(preflight.headers["access-control-allow-origin"]).toBe(
      "https://app.serendipity.example",
    );

    for (let i = 0; i < 4; i += 1) {
      const probe = await running.app.inject({ method: "GET", url: "/healthz" });
      expect(probe.statusCode).toBe(200);
      expect(probe.headers["x-content-type-options"]).toBe("nosniff");
      expect(probe.headers["x-frame-options"]).toBe("DENY");
      expect(probe.headers["strict-transport-security"]).toContain("max-age=");
    }

    expect((await running.app.inject({ method: "GET", url: "/unknown" })).statusCode).toBe(404);
    expect((await running.app.inject({ method: "GET", url: "/unknown" })).statusCode).toBe(404);
    const limited = await running.app.inject({ method: "GET", url: "/unknown" });
    expect(limited.statusCode).toBe(429);
    expect(limited.headers["retry-after"]).toBeDefined();
    expect(limited.json()).toMatchObject({ code: "rate_limited" });
    expect(preflight.headers["access-control-allow-headers"]).not.toContain("X-Dev-User-Id");
  });

  it("rate-limits per IP across varied random 404 paths and enforces body size & malformed JSON as 4xx", async () => {
    const logs = captureLogs();
    running = {
      ...(await createApi({
        env: "prod",
        logger: logs.logger,
        readiness: fixedReadiness(READY),
        rateLimit: { max: 3, windowMs: 60_000 },
        bodyLimit: 4_096,
      })),
      ...logs,
    };

    const badJson = await running.app.inject({
      method: "POST",
      url: "/unknown-json",
      headers: { "content-type": "application/json" },
      payload: '{"unterminated": ',
    });
    expect(badJson.statusCode).toBe(400);
    expect(badJson.json()).toMatchObject({ code: "invalid_request", status: 400 });

    const tooLarge = await running.app.inject({
      method: "POST",
      url: "/unknown-large",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ padding: "x".repeat(6_000) }),
    });
    expect(tooLarge.statusCode).toBe(413);
    expect(tooLarge.json()).toMatchObject({ code: "payload_too_large", status: 413 });

    // 3rd request on a completely different URL still consumes the IP's 3-request budget.
    expect((await running.app.inject({ method: "GET", url: "/spray-3" })).statusCode).toBe(404);
    // 4th request on yet another random URL is throttled (429).
    expect((await running.app.inject({ method: "GET", url: "/spray-4" })).statusCode).toBe(429);

    const metrics = (await running.app.inject({ method: "GET", url: "/metrics" })).body;
    expect(metrics).toContain("serendipity_unhandled_errors_total 0");
    expect(metrics).toContain("serendipity_auth_events_total");
    expect(metrics).toContain("serendipity_payment_webhook_events_total");
    expect(metrics).toContain("serendipity_safety_events_total");
    expect(metrics).toContain("serendipity_admin_actions_total");
    expect(metrics).toContain("serendipity_push_notifications_total");
  });

  it("allows Idempotency-Key in CORS, replays identical POSTs, rejects mismatched payloads with 409, and blocks __proto__ keys", async () => {
    const logs = captureLogs();
    let pushRegistrations = 0;
    running = {
      ...(await createApi({
        env: "test",
        logger: logs.logger,
        readiness: fixedReadiness(READY),
        corsOrigins: ["http://localhost:3000"],
        commercial: {
          env: "test",
          callers: {
            callerOf: (headers) => {
              const id = headers["x-dev-user-id"];
              return Promise.resolve(typeof id === "string" ? id : null);
            },
          },
          home: {
            forUser: () => Promise.resolve(null),
            registerPushToken: () => {
              pushRegistrations += 1;
              return Promise.resolve();
            },
          },
        },
      })),
      ...logs,
    };

    const preflight = await running.app.inject({
      method: "OPTIONS",
      url: "/v1/me/push-token",
      headers: { origin: "http://localhost:3000" },
    });
    expect(preflight.statusCode).toBe(204);
    expect(preflight.headers["access-control-allow-headers"]).toContain("Idempotency-Key");

    // Prototype-pollution payload rejected at the gateway with 400.
    const polluted = await running.app.inject({
      method: "POST",
      url: "/v1/me/push-token",
      headers: {
        "content-type": "application/json",
        "x-dev-user-id": "11111111-1111-4111-8111-111111111111",
      },
      payload:
        '{"platform":"android","token":"abc","__proto":{"ok":true},"__proto__":{"polluted":1}}',
    });
    expect(polluted.statusCode).toBe(400);
    expect(polluted.json()).toMatchObject({ code: "invalid_request", status: 400 });
    expect(pushRegistrations).toBe(0);

    // Malformed Idempotency-Key -> 400.
    const badKey = await running.app.inject({
      method: "POST",
      url: "/v1/me/push-token",
      headers: {
        "x-dev-user-id": "11111111-1111-4111-8111-111111111111",
        "idempotency-key": "short",
      },
      payload: { platform: "android", token: "tok-1" },
    });
    expect(badKey.statusCode).toBe(400);

    // First valid POST with Idempotency-Key executes once.
    const first = await running.app.inject({
      method: "POST",
      url: "/v1/me/push-token",
      headers: {
        "x-dev-user-id": "11111111-1111-4111-8111-111111111111",
        "idempotency-key": "idem-push-token-0001",
      },
      payload: { platform: "android", token: "tok-1" },
    });
    expect(first.statusCode).toBe(204);
    expect(first.headers["cache-control"]).toBe("no-store");
    expect(pushRegistrations).toBe(1);

    // Replay with identical payload returns cached 204 without re-running handler.
    const replay = await running.app.inject({
      method: "POST",
      url: "/v1/me/push-token",
      headers: {
        "x-dev-user-id": "11111111-1111-4111-8111-111111111111",
        "idempotency-key": "idem-push-token-0001",
      },
      payload: { platform: "android", token: "tok-1" },
    });
    expect(replay.statusCode).toBe(204);
    expect(replay.headers["x-idempotent-replay"]).toBe("true");
    expect(pushRegistrations).toBe(1);

    // Reuse of same Idempotency-Key by same caller with different payload -> 409 conflict.
    const mismatch = await running.app.inject({
      method: "POST",
      url: "/v1/me/push-token",
      headers: {
        "x-dev-user-id": "11111111-1111-4111-8111-111111111111",
        "idempotency-key": "idem-push-token-0001",
      },
      payload: { platform: "ios", token: "tok-different" },
    });
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.json()).toMatchObject({ code: "conflict", status: 409 });

    // Different caller using the same Idempotency-Key string has an isolated namespace.
    const otherCaller = await running.app.inject({
      method: "POST",
      url: "/v1/me/push-token",
      headers: {
        "x-dev-user-id": "22222222-2222-4222-8222-222222222222",
        "idempotency-key": "idem-push-token-0001",
      },
      payload: { platform: "ios", token: "tok-user-2" },
    });
    expect(otherCaller.statusCode).toBe(204);
    expect(pushRegistrations).toBe(2);
  });

  it("isolates Bearer-authenticated users on shared NAT Wi-Fi while still 429-throttling an abusive single token or unauthenticated flood", async () => {
    const logs = captureLogs();
    running = {
      ...(await createApi({
        env: "prod",
        logger: logs.logger,
        readiness: fixedReadiness(READY),
        rateLimit: { max: 5, windowMs: 60_000 },
      })),
      ...logs,
    };

    // 40 distinct authenticated users sharing 1 NAT IP (max: 5 per token, outer IP cap: 50) all succeed without 429ing each other
    for (let i = 0; i < 40; i += 1) {
      const token = `sa_${String(i).padStart(43, "a")}`;
      const res = await running.app.inject({
        method: "GET",
        url: "/v1/home",
        headers: { authorization: `Bearer ${token}` },
      });
      expect(res.statusCode).not.toBe(429);
    }

    // One single abusive token exceeding its own max: 5 budget hits 429 on the 6th request
    const abusiveToken = `sa_${"z".repeat(43)}`;
    for (let k = 0; k < 5; k += 1) {
      const ok = await running.app.inject({
        method: "GET",
        url: "/v1/home",
        headers: { authorization: `Bearer ${abusiveToken}` },
      });
      expect(ok.statusCode).not.toBe(429);
    }
    const throttledToken = await running.app.inject({
      method: "GET",
      url: "/v1/home",
      headers: { authorization: `Bearer ${abusiveToken}` },
    });
    expect(throttledToken.statusCode).toBe(429);

    // Unauthenticated IP flood still hits 429 after max: 5 requests
    for (let u = 0; u < 5; u += 1) {
      const ok = await running.app.inject({ method: "GET", url: "/unauth-check" });
      expect(ok.statusCode).toBe(404);
    }
    const throttledIp = await running.app.inject({ method: "GET", url: "/unauth-check" });
    expect(throttledIp.statusCode).toBe(429);
  });
});
