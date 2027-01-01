import { FAKE_SMS } from "@serendipity/auth";
import { DEPLOYED, loadConfig } from "@serendipity/config";
import type { AppConfig, ConfigProblem, Environment } from "@serendipity/config";
import { isExpoPushEndpoint } from "@serendipity/db/push";
import { FAKE_PROVIDER } from "@serendipity/identity";
import { SANDBOX_PAYMENT_PROVIDER } from "@serendipity/payments";

export interface SmsProviderConfig {
  readonly endpoint: string;
  readonly apiKey: string;
  readonly providerName: string;
}

export interface WebhookHttpProviderConfig {
  readonly name: string;
  readonly endpoint: string;
  readonly apiKey: string;
  readonly webhookSecret: string;
}

export interface AiProviderConfig {
  readonly apiKey: string;
  readonly baseUrl?: string;
  readonly model?: string;
}

export interface PushProviderConfig {
  readonly endpoint: string;
  readonly apiKey: string;
}

export interface ExternalProvidersConfig {
  readonly sms: SmsProviderConfig | null;
  readonly payment: WebhookHttpProviderConfig | null;
  readonly identity: WebhookHttpProviderConfig | null;
  readonly ai: AiProviderConfig | null;
  readonly push: PushProviderConfig | null;
}

/**
 * Everything the API process reads from its environment: the shared
 * configuration (`@serendipity/config`, which refuses cross-environment
 * mistakes) plus how this process listens, stops, rate-limits and connects
 * external commercial providers.
 */
export interface ApiSettings {
  readonly app: AppConfig;
  /** 0 asks the system for a free port. */
  readonly port: number;
  readonly host: string;
  /** How long `/readyz` reports draining before the server stops taking connections. */
  readonly shutdownDelayMs: number;
  /**
   * The key for every sign-in hash (`AUTH_SECRET`, at least 32 bytes). Dev and
   * test fall back to a fixed, public one; staging and prod must set their
   * own, and may not use that one.
   */
  readonly authSecret: string;
  readonly corsOrigins: readonly string[];
  readonly rateLimitMax: number;
  readonly rateLimitWindowMs: number;
  readonly bodyLimitBytes: number;
  readonly dbPoolMax: number;
  readonly trustProxy: boolean | string;
  readonly adminUserIds: readonly string[];
  readonly adminOperatorTokens: readonly string[];
  readonly appReviewDemoClaimCode: string | null;
  readonly providers: ExternalProvidersConfig;
}

/** The secret dev and test use when none is set. Public, so useless anywhere else. */
export const DEV_AUTH_SECRET = "serendipity-dev-auth-secret-not-for-deployed-use";

export const DEFAULT_PORT = 4000;
/** Loopback unless told otherwise; the image sets HOST=0.0.0.0. */
export const DEFAULT_HOST = "127.0.0.1";
export const MAX_SHUTDOWN_DELAY_MS = 60_000;
export const DEFAULT_RATE_LIMIT_MAX = 600;
export const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000;
/** 256 KiB JSON/webhook payload ceiling by default to protect memory on a 4 GB VPS. */
export const DEFAULT_BODY_LIMIT_BYTES = 262_144;
/** Lean PG pool sizing suited for a shared ~4 GB RAM VPS alongside worker & Postgres. */
export const DEFAULT_DB_POOL_MAX = 8;
export const DEPLOYED_TRUST_PROXY = "127.0.0.0/8,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,::1/128";
export const DEV_CORS_ORIGINS: readonly string[] = [
  "http://localhost:8081",
  "http://127.0.0.1:8081",
  "http://localhost:19006",
  "http://127.0.0.1:19006",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
];

const LOCAL_PROVIDER_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0"]);
const MIN_WEBHOOK_SECRET_BYTES = 12;
const LOWERCASE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const OPERATOR_TOKEN = /^[A-Za-z0-9._~+-]{16,200}$/;

export type ApiSettingsResult =
  | { readonly ok: true; readonly settings: ApiSettings }
  | { readonly ok: false; readonly problems: readonly ConfigProblem[] };

type Source = Readonly<Record<string, string | undefined>>;

function parseWholeNumber(
  variable: string,
  raw: string | undefined,
  fallback: number,
  max: number,
  problems: ConfigProblem[],
  min = 0,
): number {
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || value < min || value > max) {
    problems.push({
      variable,
      message: `must be a whole number from ${String(min)} to ${String(max)}, not "${raw}"`,
    });
    return fallback;
  }
  return value;
}

function parseTrustProxy(
  env: Environment | null,
  raw: string | undefined,
  problems: ConfigProblem[],
): boolean | string {
  const deployed = env !== null && DEPLOYED.includes(env);
  if (raw === undefined || raw.trim() === "") {
    return deployed ? DEPLOYED_TRUST_PROXY : false;
  }
  const trimmed = raw.trim();
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (/\s/.test(trimmed)) {
    problems.push({
      variable: "TRUST_PROXY",
      message: 'must be "true", "false", or a comma-separated IP/CIDR list',
    });
    return false;
  }
  return trimmed;
}

function validateProviderUrl(
  variable: string,
  rawUrl: string,
  env: Environment | null,
  problems: ConfigProblem[],
): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    problems.push({
      variable,
      message: `must be a valid http:// or https:// URL, not "${rawUrl}"`,
    });
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    problems.push({ variable, message: `must use http:// or https://, not "${parsed.protocol}"` });
    return false;
  }
  if (env !== null && DEPLOYED.includes(env)) {
    if (parsed.protocol !== "https:") {
      problems.push({ variable, message: `${env} requires an https:// provider URL` });
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    if (LOCAL_PROVIDER_HOSTS.has(host) || host.endsWith(".local")) {
      problems.push({ variable, message: `${env} must not use a local provider host (${host})` });
      return false;
    }
  }
  return true;
}

function parseCorsOrigins(
  env: Environment | null,
  raw: string | undefined,
  problems: ConfigProblem[],
): readonly string[] {
  if (raw === undefined || raw.trim() === "") {
    return env === "dev" || env === "test" ? DEV_CORS_ORIGINS : [];
  }
  const origins = raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "");
  for (const origin of origins) {
    if (origin === "*") {
      if (env === "staging" || env === "prod") {
        problems.push({ variable: "CORS_ORIGINS", message: `${env} must not allow wildcard "*"` });
      }
      continue;
    }
    if (!/^https?:\/\/\S+$/.test(origin)) {
      problems.push({
        variable: "CORS_ORIGINS",
        message: `each origin must be an http:// or https:// URL, not "${origin}"`,
      });
    } else if (env === "prod" && !origin.startsWith("https://")) {
      problems.push({
        variable: "CORS_ORIGINS",
        message: `prod origins must use https://, not "${origin}"`,
      });
    }
  }
  return origins;
}

function parseSmsConfig(
  env: Environment | null,
  source: Source,
  problems: ConfigProblem[],
): SmsProviderConfig | null {
  const endpoint = source["SMS_PROVIDER_URL"]?.trim() ?? "";
  const apiKey = source["SMS_PROVIDER_KEY"]?.trim() ?? "";
  const rawName = source["SMS_PROVIDER_NAME"]?.trim() ?? "";
  const providerName = rawName !== "" ? rawName : "http-sms";
  if (providerName === FAKE_SMS) {
    problems.push({
      variable: "SMS_PROVIDER_NAME",
      message: `must not use the fake SMS provider name "${FAKE_SMS}"`,
    });
  }
  if (endpoint === "" && apiKey === "") {
    return null;
  }
  let validUrl: boolean;
  if (endpoint === "") {
    problems.push({
      variable: "SMS_PROVIDER_URL",
      message: "is required when SMS_PROVIDER_KEY is set",
    });
    validUrl = false;
  } else {
    validUrl = validateProviderUrl("SMS_PROVIDER_URL", endpoint, env, problems);
  }
  if (apiKey === "") {
    problems.push({
      variable: "SMS_PROVIDER_KEY",
      message: "is required when SMS_PROVIDER_URL is set",
    });
  }
  return validUrl && apiKey !== "" && providerName !== FAKE_SMS
    ? { endpoint, apiKey, providerName }
    : null;
}

function parseWebhookHttpProvider(
  prefix: "PAYMENT" | "IDENTITY",
  defaultName: string,
  forbiddenName: string,
  requiredInEnv: boolean,
  requiredReason: string,
  env: Environment | null,
  source: Source,
  problems: ConfigProblem[],
): WebhookHttpProviderConfig | null {
  const urlVar = `${prefix}_PROVIDER_URL`;
  const keyVar = `${prefix}_PROVIDER_KEY`;
  const secretVar = `${prefix}_WEBHOOK_SECRET`;
  const nameVar = `${prefix}_PROVIDER_NAME`;
  const endpoint = source[urlVar]?.trim() ?? "";
  const apiKey = source[keyVar]?.trim() ?? "";
  const webhookSecret = source[secretVar]?.trim() ?? "";
  const rawName = source[nameVar]?.trim() ?? "";
  const name = rawName !== "" ? rawName : defaultName;

  if (name === forbiddenName) {
    problems.push({
      variable: nameVar,
      message: `must not use sandbox/fake provider name "${forbiddenName}"`,
    });
  }

  if (endpoint === "" && apiKey === "" && webhookSecret === "") {
    if (requiredInEnv) {
      problems.push({ variable: urlVar, message: requiredReason });
      problems.push({ variable: keyVar, message: requiredReason });
      problems.push({ variable: secretVar, message: requiredReason });
    }
    return null;
  }
  let validUrl: boolean;
  if (endpoint === "") {
    problems.push({
      variable: urlVar,
      message: `is required when ${prefix} provider is configured`,
    });
    validUrl = false;
  } else {
    validUrl = validateProviderUrl(urlVar, endpoint, env, problems);
  }
  if (apiKey === "") {
    problems.push({
      variable: keyVar,
      message: `is required when ${prefix} provider is configured`,
    });
  }
  if (webhookSecret === "") {
    problems.push({
      variable: secretVar,
      message: `is required when ${prefix} provider is configured`,
    });
  } else if (env !== null && DEPLOYED.includes(env)) {
    if (Buffer.byteLength(webhookSecret, "utf8") < MIN_WEBHOOK_SECRET_BYTES) {
      problems.push({
        variable: secretVar,
        message: `must be at least ${String(MIN_WEBHOOK_SECRET_BYTES)} bytes in ${env}`,
      });
    } else if (webhookSecret === DEV_AUTH_SECRET) {
      problems.push({
        variable: secretVar,
        message: `${env} must not use the public dev secret`,
      });
    }
  }
  return validUrl && apiKey !== "" && webhookSecret !== "" && name !== forbiddenName
    ? { name, endpoint, apiKey, webhookSecret }
    : null;
}

function parseAiConfig(
  env: Environment | null,
  source: Source,
  problems: ConfigProblem[],
): AiProviderConfig | null {
  const apiKey = source["AI_API_KEY"]?.trim() ?? "";
  const baseUrl = source["AI_API_BASE_URL"]?.trim();
  const model = source["AI_MODEL"]?.trim();
  if (baseUrl !== undefined && baseUrl !== "") {
    validateProviderUrl("AI_API_BASE_URL", baseUrl, env, problems);
  }
  if (apiKey === "") {
    return null;
  }
  return {
    apiKey,
    ...(baseUrl !== undefined && baseUrl !== "" ? { baseUrl } : {}),
    ...(model !== undefined && model !== "" ? { model } : {}),
  };
}

function parsePushConfig(
  env: Environment | null,
  source: Source,
  problems: ConfigProblem[],
): PushProviderConfig | null {
  const endpoint = source["PUSH_WEBHOOK_URL"]?.trim() ?? "";
  const rawPushKey = source["PUSH_WEBHOOK_KEY"]?.trim() ?? "";
  const expoAccessToken = source["EXPO_ACCESS_TOKEN"]?.trim() ?? "";
  if (endpoint === "" && rawPushKey === "") return null;

  let validUrl: boolean;
  if (endpoint === "") {
    problems.push({
      variable: "PUSH_WEBHOOK_URL",
      message: "is required when PUSH_WEBHOOK_KEY is set",
    });
    validUrl = false;
  } else {
    validUrl = validateProviderUrl("PUSH_WEBHOOK_URL", endpoint, env, problems);
  }

  const expoEndpoint = validUrl && isExpoPushEndpoint(endpoint);
  const apiKey = rawPushKey !== "" ? rawPushKey : expoEndpoint ? expoAccessToken : "";

  let validKey = true;
  if (apiKey === "") {
    if (!expoEndpoint) {
      problems.push({
        variable: "PUSH_WEBHOOK_KEY",
        message: "is required when PUSH_WEBHOOK_URL is set",
      });
      validKey = false;
    }
  } else if (env !== null && DEPLOYED.includes(env)) {
    const keyVar = rawPushKey !== "" ? "PUSH_WEBHOOK_KEY" : "EXPO_ACCESS_TOKEN";
    if (Buffer.byteLength(apiKey, "utf8") < MIN_WEBHOOK_SECRET_BYTES) {
      problems.push({
        variable: keyVar,
        message: `must be at least ${String(MIN_WEBHOOK_SECRET_BYTES)} bytes in ${env}`,
      });
      validKey = false;
    } else if (apiKey === DEV_AUTH_SECRET) {
      problems.push({
        variable: keyVar,
        message: `${env} must not use the public dev secret`,
      });
      validKey = false;
    }
  }
  return validUrl && validKey ? { endpoint, apiKey } : null;
}

function parseAdminUserIds(raw: string | undefined, problems: ConfigProblem[]): readonly string[] {
  if (raw === undefined || raw.trim() === "") return [];
  const entries = raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "");
  const valid: string[] = [];
  for (const item of entries) {
    if (!LOWERCASE_UUID.test(item)) {
      problems.push({
        variable: "ADMIN_USER_IDS",
        message: `each entry must be a lowercase UUID, not "${item}"`,
      });
    } else if (!valid.includes(item)) {
      valid.push(item);
    }
  }
  return valid;
}

function parseAdminOperatorTokens(
  env: Environment | null,
  raw: string | undefined,
  problems: ConfigProblem[],
): readonly string[] {
  if (raw === undefined || raw.trim() === "") return [];
  const entries = raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "");
  const deployed = env !== null && DEPLOYED.includes(env);
  const valid: string[] = [];
  for (const token of entries) {
    if (!OPERATOR_TOKEN.test(token)) {
      problems.push({
        variable: "ADMIN_OPERATOR_TOKENS",
        message: "each token must be 16 to 200 characters of [A-Za-z0-9._~+-]",
      });
      continue;
    }
    if (deployed) {
      if (Buffer.byteLength(token, "utf8") < 32) {
        problems.push({
          variable: "ADMIN_OPERATOR_TOKENS",
          message: `each token must be at least 32 bytes in ${env}`,
        });
        continue;
      }
      if (token === DEV_AUTH_SECRET) {
        problems.push({
          variable: "ADMIN_OPERATOR_TOKENS",
          message: `${env} must not use the public dev secret`,
        });
        continue;
      }
    }
    if (!valid.includes(token)) valid.push(token);
  }
  return valid;
}

function parseReviewDemoClaimCode(
  raw: string | undefined,
  problems: ConfigProblem[],
): string | null {
  if (raw === undefined || raw.trim() === "") return null;
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "");
  if (!/^[A-Z0-9]{6}$/.test(cleaned)) {
    problems.push({
      variable: "APP_REVIEW_DEMO_CLAIM_CODE",
      message: "must be a 6-character alphanumeric code",
    });
    return null;
  }
  return cleaned;
}

/** Reads and checks every setting, collecting all problems, the shared configuration's included. */
export function loadApiSettings(source: Source): ApiSettingsResult {
  const loaded = loadConfig(source);
  const problems: ConfigProblem[] = loaded.ok ? [] : [...loaded.problems];
  const env = loaded.ok ? loaded.config.env : null;
  const paidBookingInDeployed =
    loaded.ok && DEPLOYED.includes(loaded.config.env) && loaded.config.features.paidBooking;
  const requireKycInProd =
    loaded.ok && loaded.config.env === "prod" && loaded.config.features.requireKyc;

  const port = parseWholeNumber("PORT", source["PORT"], DEFAULT_PORT, 65_535, problems);
  const host = source["HOST"] ?? DEFAULT_HOST;
  if (host === "" || /\s/.test(host)) {
    problems.push({ variable: "HOST", message: "must be a host name or address" });
  }
  const shutdownDelayMs = parseWholeNumber(
    "SHUTDOWN_DELAY_MS",
    source["SHUTDOWN_DELAY_MS"],
    0,
    MAX_SHUTDOWN_DELAY_MS,
    problems,
  );

  const authSecret = parseAuthSecret(env, source["AUTH_SECRET"], problems);
  const corsOrigins = parseCorsOrigins(env, source["CORS_ORIGINS"], problems);
  const rateLimitMax = parseWholeNumber(
    "RATE_LIMIT_MAX",
    source["RATE_LIMIT_MAX"],
    DEFAULT_RATE_LIMIT_MAX,
    10_000,
    problems,
    0,
  );
  const rateLimitWindowMs = parseWholeNumber(
    "RATE_LIMIT_WINDOW_MS",
    source["RATE_LIMIT_WINDOW_MS"],
    DEFAULT_RATE_LIMIT_WINDOW_MS,
    3_600_000,
    problems,
    1_000,
  );
  const bodyLimitBytes = parseWholeNumber(
    "BODY_LIMIT_BYTES",
    source["BODY_LIMIT_BYTES"],
    DEFAULT_BODY_LIMIT_BYTES,
    10_485_760,
    problems,
    4_096,
  );
  const dbPoolMax = parseWholeNumber(
    "DB_POOL_MAX",
    source["DB_POOL_MAX"],
    DEFAULT_DB_POOL_MAX,
    50,
    problems,
    1,
  );
  const trustProxy = parseTrustProxy(env, source["TRUST_PROXY"], problems);
  const adminUserIds = parseAdminUserIds(source["ADMIN_USER_IDS"], problems);
  const adminOperatorTokens = parseAdminOperatorTokens(
    env,
    source["ADMIN_OPERATOR_TOKENS"],
    problems,
  );
  const appReviewDemoClaimCode = parseReviewDemoClaimCode(
    source["APP_REVIEW_DEMO_CLAIM_CODE"],
    problems,
  );

  const providers: ExternalProvidersConfig = {
    sms: parseSmsConfig(env, source, problems),
    payment: parseWebhookHttpProvider(
      "PAYMENT",
      "http-pay",
      SANDBOX_PAYMENT_PROVIDER,
      paidBookingInDeployed,
      `is required in ${env ?? "prod"} when FEATURE_PAID_BOOKING=true`,
      env,
      source,
      problems,
    ),
    identity: parseWebhookHttpProvider(
      "IDENTITY",
      "http-kyc",
      FAKE_PROVIDER,
      requireKycInProd,
      "is required in prod when FEATURE_REQUIRE_KYC=true",
      env,
      source,
      problems,
    ),
    ai: parseAiConfig(env, source, problems),
    push: parsePushConfig(env, source, problems),
  };

  if (!loaded.ok || problems.length > 0) return { ok: false, problems };
  return {
    ok: true,
    settings: {
      app: loaded.config,
      port,
      host,
      shutdownDelayMs,
      authSecret,
      corsOrigins,
      rateLimitMax,
      rateLimitWindowMs,
      bodyLimitBytes,
      dbPoolMax,
      trustProxy,
      adminUserIds,
      adminOperatorTokens,
      appReviewDemoClaimCode,
      providers,
    },
  };
}

function parseAuthSecret(
  env: AppConfig["env"] | null,
  raw: string | undefined,
  problems: ConfigProblem[],
): string {
  const variable = "AUTH_SECRET";
  const deployed = env === "staging" || env === "prod";
  if (raw === undefined || raw === "") {
    if (deployed) problems.push({ variable, message: `${env} needs its own sign-in secret` });
    return DEV_AUTH_SECRET;
  }
  if (Buffer.byteLength(raw, "utf8") < 32) {
    problems.push({ variable, message: "must be at least 32 bytes" });
  } else if (deployed && raw === DEV_AUTH_SECRET) {
    problems.push({ variable, message: `${env} must not use the public dev secret` });
  }
  return raw;
}
