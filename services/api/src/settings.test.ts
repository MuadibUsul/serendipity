import { describe, expect, it } from "vitest";

import {
  DEFAULT_HOST,
  DEFAULT_PORT,
  DEV_AUTH_SECRET,
  MAX_SHUTDOWN_DELAY_MS,
  loadApiSettings,
} from "./settings.js";

const DEV = {
  APP_ENV: "dev",
  DATABASE_URL: "postgresql://serendipity:serendipity@127.0.0.1:55432/serendipity_dev",
};

function problemsOf(source: Record<string, string>): string[] {
  const result = loadApiSettings(source);
  return result.ok ? [] : result.problems.map((problem) => problem.variable);
}

describe("loadApiSettings", () => {
  it("defaults to loopback on port 4000 with no drain delay", () => {
    const result = loadApiSettings(DEV);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.settings.port).toBe(DEFAULT_PORT);
    expect(result.settings.host).toBe(DEFAULT_HOST);
    expect(result.settings.shutdownDelayMs).toBe(0);
    expect(result.settings.app.env).toBe("dev");
  });

  it("reads PORT, HOST and SHUTDOWN_DELAY_MS", () => {
    const result = loadApiSettings({
      ...DEV,
      PORT: "0",
      HOST: "0.0.0.0",
      SHUTDOWN_DELAY_MS: String(MAX_SHUTDOWN_DELAY_MS),
    });
    expect(result.ok && result.settings).toMatchObject({
      port: 0,
      host: "0.0.0.0",
      shutdownDelayMs: MAX_SHUTDOWN_DELAY_MS,
    });
  });

  it.each(["65536", "-1", "4000.5", "http", " 4000", "1e3"])("refuses PORT=%j", (port) => {
    expect(problemsOf({ ...DEV, PORT: port })).toEqual(["PORT"]);
  });

  it.each(["", "two words"])("refuses HOST=%j", (host) => {
    expect(problemsOf({ ...DEV, HOST: host })).toEqual(["HOST"]);
  });

  it("refuses a drain delay over a minute", () => {
    expect(problemsOf({ ...DEV, SHUTDOWN_DELAY_MS: String(MAX_SHUTDOWN_DELAY_MS + 1) })).toEqual([
      "SHUTDOWN_DELAY_MS",
    ]);
  });

  it("reports the shared configuration's problems together with its own", () => {
    const problems = problemsOf({
      APP_ENV: "prod",
      DATABASE_URL: "postgresql://serendipity:serendipity@localhost/serendipity_dev",
      PORT: "http",
    });
    expect(problems).toContain("DATABASE_URL");
    expect(problems).toContain("SECRET_STORE");
    expect(problems).toContain("PORT");
  });

  it("refuses to start without a known environment", () => {
    expect(problemsOf({ ...DEV, APP_ENV: "production" })).toEqual(["APP_ENV"]);
  });
});

describe("AUTH_SECRET", () => {
  const STAGING = {
    APP_ENV: "staging",
    SECRET_STORE: "secret-store://serendipity-staging",
    DATABASE_URL:
      "postgresql://serendipity_app:s3cret@db.example.invalid:5432/serendipity_staging?sslmode=verify-full",
  };
  const OWN = "k".repeat(48);

  it("falls back to the public dev secret in dev, and takes a long enough one", () => {
    const fallback = loadApiSettings(DEV);
    expect(fallback.ok && fallback.settings.authSecret).toBe(DEV_AUTH_SECRET);
    const own = loadApiSettings({ ...DEV, AUTH_SECRET: OWN });
    expect(own.ok && own.settings.authSecret).toBe(OWN);
  });

  it("refuses a short secret anywhere", () => {
    expect(problemsOf({ ...DEV, AUTH_SECRET: "short" })).toEqual(["AUTH_SECRET"]);
  });

  it("makes staging and prod bring their own, never the dev one", () => {
    expect(problemsOf(STAGING)).toEqual(["AUTH_SECRET"]);
    expect(problemsOf({ ...STAGING, AUTH_SECRET: DEV_AUTH_SECRET })).toEqual(["AUTH_SECRET"]);
    expect(problemsOf({ ...STAGING, AUTH_SECRET: OWN })).toEqual([]);
  });

  it("validates CORS_ORIGINS, rate limits and partial provider configs", () => {
    expect(problemsOf({ ...STAGING, AUTH_SECRET: OWN, CORS_ORIGINS: "*" })).toEqual([
      "CORS_ORIGINS",
    ]);
    expect(problemsOf({ ...DEV, RATE_LIMIT_MAX: "-1" })).toEqual(["RATE_LIMIT_MAX"]);
    expect(problemsOf({ ...DEV, SMS_PROVIDER_URL: "https://sms.example.test" })).toEqual([
      "SMS_PROVIDER_KEY",
    ]);

    const ok = loadApiSettings({
      ...STAGING,
      AUTH_SECRET: OWN,
      CORS_ORIGINS: "https://app.serendipity.example",
      SMS_PROVIDER_URL: "https://sms.example.test",
      SMS_PROVIDER_KEY: "sms-key",
      AI_API_KEY: "ai-key",
      AI_MODEL: "gpt-4o-mini",
    });
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(ok.settings.corsOrigins).toEqual(["https://app.serendipity.example"]);
    expect(ok.settings.providers.sms?.apiKey).toBe("sms-key");
    expect(ok.settings.providers.ai?.model).toBe("gpt-4o-mini");
  });

  it("allows lightweight cold-start prod without KYC/SMS/AI keys while enforcing fail-fast checks when FEATURE_REQUIRE_KYC=true or FEATURE_PAID_BOOKING=true", () => {
    const PROD_BASE = {
      APP_ENV: "prod",
      SECRET_STORE: "aws-sm://ap-east-1/serendipity-prod",
      DATABASE_URL:
        "postgresql://serendipity_app:s3cret-prod-pw@db.prod.example.invalid:5432/serendipity_prod?sslmode=verify-full",
      AUTH_SECRET: OWN,
      CORS_ORIGINS: "https://app.serendipity.example",
    };

    // Lightweight cold-start prod boots cleanly without SMS, KYC, Payment, or built-in AI keys,
    // and supports keyless native Expo Push (`exp.host`).
    const coldStartProd = loadApiSettings({
      ...PROD_BASE,
      PUSH_WEBHOOK_URL: "https://exp.host/--/api/v2/push/send",
    });
    expect(coldStartProd.ok).toBe(true);
    if (coldStartProd.ok) {
      expect(coldStartProd.settings.app.features.requireKyc).toBe(false);
      expect(coldStartProd.settings.providers.sms).toBeNull();
      expect(coldStartProd.settings.providers.identity).toBeNull();
      expect(coldStartProd.settings.providers.ai).toBeNull();
      expect(coldStartProd.settings.providers.push).toEqual({
        endpoint: "https://exp.host/--/api/v2/push/send",
        apiKey: "",
      });
    }

    // EXPO_ACCESS_TOKEN is accepted as optional Bearer credential for exp.host
    const coldStartExpoToken = loadApiSettings({
      ...PROD_BASE,
      PUSH_WEBHOOK_URL: "https://exp.host/--/api/v2/push/send",
      EXPO_ACCESS_TOKEN: "expo-prod-access-token-12345",
    });
    expect(coldStartExpoToken.ok && coldStartExpoToken.settings.providers.push?.apiKey).toBe(
      "expo-prod-access-token-12345",
    );

    // Enabling FEATURE_REQUIRE_KYC=true in prod requires IDENTITY_PROVIDER_*.
    expect(problemsOf({ ...PROD_BASE, FEATURE_REQUIRE_KYC: "true" })).toEqual(
      expect.arrayContaining([
        "IDENTITY_PROVIDER_URL",
        "IDENTITY_PROVIDER_KEY",
        "IDENTITY_WEBHOOK_SECRET",
      ]),
    );

    const FULL_PROD = {
      ...PROD_BASE,
      FEATURE_REQUIRE_KYC: "true",
      SMS_PROVIDER_URL: "https://sms.prod.example.invalid/v1/send",
      SMS_PROVIDER_KEY: "prod-sms-key",
      IDENTITY_PROVIDER_URL: "https://kyc.prod.example.invalid/v1",
      IDENTITY_PROVIDER_KEY: "prod-kyc-key",
      IDENTITY_WEBHOOK_SECRET: "kyc-webhook-secret-prod-12345",
      AI_API_KEY: "prod-ai-key",
    };
    const validProd = loadApiSettings(FULL_PROD);
    expect(validProd.ok).toBe(true);

    // FEATURE_PAID_BOOKING=true in prod requires PAYMENT_PROVIDER_*.
    expect(problemsOf({ ...FULL_PROD, FEATURE_PAID_BOOKING: "true" })).toEqual(
      expect.arrayContaining([
        "PAYMENT_PROVIDER_URL",
        "PAYMENT_PROVIDER_KEY",
        "PAYMENT_WEBHOOK_SECRET",
      ]),
    );

    // Rejects fake/sandbox provider names, non-HTTPS URLs, local hosts, and HTTP CORS in prod.
    expect(problemsOf({ ...FULL_PROD, SMS_PROVIDER_NAME: "fake-sms" })).toEqual([
      "SMS_PROVIDER_NAME",
    ]);
    expect(problemsOf({ ...FULL_PROD, IDENTITY_PROVIDER_NAME: "fake" })).toEqual([
      "IDENTITY_PROVIDER_NAME",
    ]);
    expect(
      problemsOf({
        ...FULL_PROD,
        FEATURE_PAID_BOOKING: "true",
        PAYMENT_PROVIDER_NAME: "sandbox-pay",
        PAYMENT_PROVIDER_URL: "https://pay.prod.example.invalid/v1",
        PAYMENT_PROVIDER_KEY: "pay-key",
        PAYMENT_WEBHOOK_SECRET: "pay-webhook-secret-12345",
      }),
    ).toEqual(["PAYMENT_PROVIDER_NAME"]);
    expect(
      problemsOf({ ...FULL_PROD, SMS_PROVIDER_URL: "http://sms.prod.example.invalid/v1" }),
    ).toEqual(["SMS_PROVIDER_URL"]);
    expect(
      problemsOf({ ...FULL_PROD, IDENTITY_PROVIDER_URL: "https://127.0.0.1:8443/v1" }),
    ).toEqual(["IDENTITY_PROVIDER_URL"]);
    expect(problemsOf({ ...FULL_PROD, CORS_ORIGINS: "http://app.serendipity.example" })).toEqual([
      "CORS_ORIGINS",
    ]);

    // Resource settings validation.
    expect(problemsOf({ ...DEV, DB_POOL_MAX: "0" })).toEqual(["DB_POOL_MAX"]);
    expect(problemsOf({ ...DEV, BODY_LIMIT_BYTES: "100" })).toEqual(["BODY_LIMIT_BYTES"]);
    expect(problemsOf({ ...DEV, TRUST_PROXY: "invalid value" })).toEqual(["TRUST_PROXY"]);

    // Staff RBAC & Push settings validation in prod.
    expect(problemsOf({ ...FULL_PROD, ADMIN_USER_IDS: "not-a-uuid" })).toEqual(["ADMIN_USER_IDS"]);
    expect(problemsOf({ ...FULL_PROD, ADMIN_OPERATOR_TOKENS: "too-short-for-prod-16" })).toEqual([
      "ADMIN_OPERATOR_TOKENS",
    ]);
    expect(problemsOf({ ...FULL_PROD, ADMIN_OPERATOR_TOKENS: DEV_AUTH_SECRET })).toEqual([
      "ADMIN_OPERATOR_TOKENS",
    ]);
    expect(
      problemsOf({
        ...FULL_PROD,
        PUSH_WEBHOOK_URL: "http://push.prod.example.invalid/v1",
        PUSH_WEBHOOK_KEY: "push-prod-secret-key",
      }),
    ).toEqual(["PUSH_WEBHOOK_URL"]);
    expect(
      problemsOf({
        ...FULL_PROD,
        PUSH_WEBHOOK_URL: "https://push.prod.example.invalid/v1",
      }),
    ).toEqual(["PUSH_WEBHOOK_KEY"]);

    const fullWithAdminAndPush = loadApiSettings({
      ...FULL_PROD,
      ADMIN_USER_IDS: "11111111-1111-4111-8111-111111111111, 11111111-1111-4111-8111-111111111111",
      ADMIN_OPERATOR_TOKENS: "prod-operator-token-high-entropy-0123456789",
      PUSH_WEBHOOK_URL: "https://push.prod.example.invalid/v1/notify",
      PUSH_WEBHOOK_KEY: "prod-push-gateway-secret-key",
    });
    expect(fullWithAdminAndPush.ok).toBe(true);
    if (fullWithAdminAndPush.ok) {
      expect(fullWithAdminAndPush.settings.adminUserIds).toEqual([
        "11111111-1111-4111-8111-111111111111",
      ]);
      expect(fullWithAdminAndPush.settings.adminOperatorTokens).toEqual([
        "prod-operator-token-high-entropy-0123456789",
      ]);
      expect(fullWithAdminAndPush.settings.providers.push).toEqual({
        endpoint: "https://push.prod.example.invalid/v1/notify",
        apiKey: "prod-push-gateway-secret-key",
      });
    }
  });

  it("parses and validates APP_REVIEW_DEMO_CLAIM_CODE", () => {
    const omitted = loadApiSettings(DEV);
    expect(omitted.ok && omitted.settings.appReviewDemoClaimCode).toBeNull();

    const normalized = loadApiSettings({ ...DEV, APP_REVIEW_DEMO_CLAIM_CODE: " play-27 " });
    expect(normalized.ok && normalized.settings.appReviewDemoClaimCode).toBe("PLAY27");

    expect(problemsOf({ ...DEV, APP_REVIEW_DEMO_CLAIM_CODE: "TOO-LONG" })).toEqual([
      "APP_REVIEW_DEMO_CLAIM_CODE",
    ]);
    expect(problemsOf({ ...DEV, APP_REVIEW_DEMO_CLAIM_CODE: "AB12!" })).toEqual([
      "APP_REVIEW_DEMO_CLAIM_CODE",
    ]);
  });
});
