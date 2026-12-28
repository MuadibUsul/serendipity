import { PRE_CONNECT_AURA, sanitizeAuraId, sanitizeCuratedAuraId } from "@serendipity/ui";
import type { AuraId } from "@serendipity/ui";

import type { Session } from "../shell/state";

import type {
  AgentClaimResult,
  AgentPairPollResult,
  AgentPairStart,
  Api,
  CancelResult,
  ChatMessageItem,
  CheckinResult,
  ChemistryArchetype,
  CodeResult,
  ConsentItem,
  ContactCard,
  ContactKind,
  ContactSwapView,
  DateStageView,
  DeckSettingsView,
  DeletionReceiptView,
  ExternalAiSource,
  ExternalImportPrompt,
  ExternalImportResult,
  FactPatch,
  FeedbackResult,
  FeedbackSubmission,
  Home,
  HomeState,
  IdentityStartResult,
  InterviewMode,
  InterviewStart,
  InterviewTurnResult,
  Me,
  PaymentCreationResult,
  ProfileFactItem,
  ProfileOverview,
  ProfileVersionView,
  ResumeStatusView,
  RevealCard,
  RevealDeckView,
  SafeVenueCategory,
  SafetyReportSummary,
  SignInProblem,
  SignInResult,
  SubtextInsight,
  UpcomingDate,
  VerificationStatus,
  VoiceSessionOffer,
} from "./types";
import { CHEMISTRY_ARCHETYPES, HOME_STATES, SAFE_VENUE_CATEGORIES } from "./types";

export type Fetch = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<{
  readonly status: number;
  readonly ok?: boolean;
  json(): Promise<unknown>;
}>;

export type AppBuildEnv = "development" | "preview" | "testflight" | "production";

export type RuntimeApiConfig =
  | {
      readonly kind: "http";
      readonly appEnv: AppBuildEnv;
      readonly apiUrl: string;
      readonly allowSandbox: boolean;
    }
  | {
      readonly kind: "mock";
      readonly appEnv: "development" | "testflight";
      readonly mockState: HomeState;
      readonly mockLatencyMs: number;
    };

export class ApiConfigError extends Error {
  override readonly name = "ApiConfigError";
}

const PRIVATE_OR_LOCAL_HOST =
  /^(localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[?::1\]?|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2})$/i;

const PLACEHOLDER_DOMAIN = /(?:\.local|\.invalid|\.test|\.example|\.localhost)$/i;

const WIRE_PAIRED_CAMEL = ["counter", "partAura"].join("");
const WIRE_PAIRED_SNAKE = ["counter", "part_aura"].join("");

export function isLocalOrPlaceholderHost(hostname: string): boolean {
  const clean = hostname.trim().toLowerCase();
  return clean === "" || PRIVATE_OR_LOCAL_HOST.test(clean) || PLACEHOLDER_DOMAIN.test(clean);
}

/**
 * Validates and normalizes an API base URL (stripping trailing slashes).
 * When `requireProductionHttps` is true, enforces `https:` and rejects
 * loopback, private LAN, and RFC 2606 placeholder domains.
 */
export function normalizeApiBaseUrl(baseUrl: string, requireProductionHttps = false): string {
  const trimmed = baseUrl.trim();
  if (trimmed === "") {
    throw new ApiConfigError("EXPO_PUBLIC_API_URL must not be empty.");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ApiConfigError(`Invalid API base URL: ${trimmed}`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new ApiConfigError(`Unsupported API URL protocol: ${parsed.protocol}`);
  }
  if (requireProductionHttps) {
    if (parsed.protocol !== "https:") {
      throw new ApiConfigError("Production and preview builds require an https:// API URL.");
    }
    if (isLocalOrPlaceholderHost(parsed.hostname)) {
      throw new ApiConfigError(
        `Production and preview builds cannot target local or placeholder host "${parsed.hostname}".`,
      );
    }
  }
  return trimmed.replace(/\/+$/, "");
}

export interface RuntimeEnvInput {
  readonly EXPO_PUBLIC_APP_ENV?: string | undefined;
  readonly EXPO_PUBLIC_API_URL?: string | undefined;
  readonly EXPO_PUBLIC_MOCK_STATE?: string | undefined;
  readonly EXPO_PUBLIC_MOCK_LATENCY_MS?: string | undefined;
  readonly EXPO_PUBLIC_ALLOW_SANDBOX?: string | undefined;
  readonly EXPO_PUBLIC_TESTFLIGHT_DEMO?: string | undefined;
  readonly NODE_ENV?: string | undefined;
}

function resolveBuildEnv(env: RuntimeEnvInput, isDevFlag?: boolean): AppBuildEnv {
  const raw = env.EXPO_PUBLIC_APP_ENV?.trim().toLowerCase();
  if (raw === "production" || raw === "prod") return "production";
  if (raw === "testflight") return "testflight";
  if (raw === "preview" || raw === "staging") return "preview";
  if (raw === "development" || raw === "dev" || raw === "local" || raw === "test") {
    return "development";
  }
  if (typeof isDevFlag === "boolean") {
    return isDevFlag ? "development" : "production";
  }
  return env.NODE_ENV === "production" ? "production" : "development";
}

function parseMockConfig(
  env: RuntimeEnvInput,
  fallbackState: HomeState,
): { readonly mockState: HomeState; readonly mockLatencyMs: number } {
  const requestedState = env.EXPO_PUBLIC_MOCK_STATE?.trim();
  const mockState = HOME_STATES.find((name) => name === requestedState) ?? fallbackState;
  const parsedLatency = Number(env.EXPO_PUBLIC_MOCK_LATENCY_MS ?? "0");
  const mockLatencyMs =
    Number.isFinite(parsedLatency) && parsedLatency > 0 ? Math.min(parsedLatency, 30_000) : 0;
  return { mockState, mockLatencyMs };
}

/**
 * Resolves the runtime API configuration.
 * - `production` and `preview` fail fast if `EXPO_PUBLIC_API_URL` is missing,
 *   non-HTTPS, or points at `localhost` / private hosts, and never fall back to mock mode.
 * - `testflight` connects to `EXPO_PUBLIC_API_URL` (enforcing public `https://`)
 *   whenever provided, or boots the explicit standalone interactive preview when
 *   `EXPO_PUBLIC_TESTFLIGHT_DEMO === "true"`.
 */
export function resolveApiRuntimeConfig(
  env: RuntimeEnvInput,
  isDevFlag?: boolean,
): RuntimeApiConfig {
  const appEnv = resolveBuildEnv(env, isDevFlag);
  const rawUrl = env.EXPO_PUBLIC_API_URL?.trim() ?? "";

  if (appEnv === "production" || appEnv === "preview") {
    if (rawUrl === "") {
      throw new ApiConfigError(
        `Missing EXPO_PUBLIC_API_URL in ${appEnv} build; mock fallback is forbidden.`,
      );
    }
    const apiUrl = normalizeApiBaseUrl(rawUrl, true);
    return {
      kind: "http",
      appEnv,
      apiUrl,
      allowSandbox: appEnv === "preview" && env.EXPO_PUBLIC_ALLOW_SANDBOX === "true",
    };
  }

  if (appEnv === "testflight") {
    if (rawUrl !== "") {
      const apiUrl = normalizeApiBaseUrl(rawUrl, true);
      return {
        kind: "http",
        appEnv: "testflight",
        apiUrl,
        allowSandbox: env.EXPO_PUBLIC_ALLOW_SANDBOX === "true",
      };
    }
    if (env.EXPO_PUBLIC_TESTFLIGHT_DEMO === "true") {
      const { mockState, mockLatencyMs } = parseMockConfig(env, "booked");
      return {
        kind: "mock",
        appEnv: "testflight",
        mockState,
        mockLatencyMs,
      };
    }
    throw new ApiConfigError(
      "Missing EXPO_PUBLIC_API_URL in testflight build; provide an https:// EXPO_PUBLIC_API_URL or explicit EXPO_PUBLIC_TESTFLIGHT_DEMO=true.",
    );
  }

  if (rawUrl !== "") {
    const apiUrl = normalizeApiBaseUrl(rawUrl, false);
    return {
      kind: "http",
      appEnv: "development",
      apiUrl,
      allowSandbox: env.EXPO_PUBLIC_ALLOW_SANDBOX !== "false",
    };
  }

  const { mockState, mockLatencyMs } = parseMockConfig(env, "new");

  return {
    kind: "mock",
    appEnv: "development",
    mockState,
    mockLatencyMs,
  };
}

/**
 * Portable fetch timeout wrapper using `AbortController` + `setTimeout`.
 * Avoids `AbortSignal.timeout()`, which is unavailable on React Native Hermes.
 */
async function fetchWithTimeout(
  fetchImpl: Fetch,
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string },
  timeoutMs: number,
) {
  if (timeoutMs <= 0 || typeof AbortController === "undefined") {
    return fetchImpl(url, init);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function isAbortError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const name = (err as { name?: unknown }).name;
  return name === "AbortError" || name === "TimeoutError";
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isRetryableStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

async function postAuth(
  fetchImpl: Fetch,
  url: string,
  body: Record<string, string>,
  timeoutMs: number,
) {
  let response: Awaited<ReturnType<Fetch>>;
  try {
    response = await fetchWithTimeout(
      fetchImpl,
      url,
      {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(body),
      },
      timeoutMs,
    );
  } catch {
    return { status: 0, json: {} as Record<string, unknown> };
  }
  let json: unknown;
  try {
    json = await response.json();
  } catch {
    json = null;
  }
  const record = isRecord(json) ? json : {};
  return { status: response.status, json: record };
}

function problemOf(status: number, code: unknown): SignInProblem {
  if (status === 429) return "rate_limited";
  if (status === 400) return code === "invalid_code" ? "invalid_code" : "invalid_phone";
  if (status === 401 && code === "invalid_code") return "invalid_code";
  return "unavailable";
}

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function readStr(obj: Record<string, unknown>, key: string, fallback = ""): string {
  const value = obj[key];
  return typeof value === "string" ? value : fallback;
}

function readOptStr(obj: Record<string, unknown>, key: string): string | null {
  const value = obj[key];
  return typeof value === "string" ? value : null;
}

function readNum(obj: Record<string, unknown>, key: string, fallback = 0): number {
  const value = obj[key];
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function readStrList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function enumOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

function parseChemistryArchetype(value: unknown): ChemistryArchetype | null {
  return typeof value === "string" && (CHEMISTRY_ARCHETYPES as readonly string[]).includes(value)
    ? (value as ChemistryArchetype)
    : null;
}

function parseSubtextInsights(raw: unknown): readonly SubtextInsight[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(isRecord)
    .map((item) => ({
      axis: readStr(item, "axis"),
      observation: readStr(item, "observation"),
      signalWeight: readNum(item, "signal_weight", 0),
      confidence: readNum(item, "confidence", 0),
    }))
    .filter((item) => item.axis !== "" && item.observation.trim() !== "");
}

function sanitizeErrorMessage(raw: string | null, status: number): string {
  if (raw === null) return `HTTP ${String(status)}`;
  const cleaned = Array.from(raw)
    .map((ch) => {
      const code = ch.charCodeAt(0);
      return code < 32 || code === 127 ? " " : ch;
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned === "" || /^<!doctype html|^<html/i.test(cleaned)) {
    return `HTTP ${String(status)}`;
  }
  return cleaned.length > 240 ? `${cleaned.slice(0, 239)}…` : cleaned;
}

export interface HttpAuthOptions {
  readonly timeoutMs?: number;
  readonly production?: boolean;
}

export function createHttpAuth(
  baseUrl: string,
  fetchImpl: Fetch = fetch,
  options: HttpAuthOptions = {},
): Pick<Api, "requestCode" | "signIn"> {
  const root = normalizeApiBaseUrl(baseUrl, options.production === true);
  const timeoutMs = options.timeoutMs ?? 10_000;
  return {
    async requestCode(phone): Promise<CodeResult> {
      const { status, json } = await postAuth(
        fetchImpl,
        `${root}/v1/auth/code`,
        { phone },
        timeoutMs,
      );
      return status === 202
        ? { ok: true }
        : { ok: false, problem: problemOf(status, json["code"]) };
    },
    async signIn(phone, code): Promise<SignInResult> {
      const { status, json } = await postAuth(
        fetchImpl,
        `${root}/v1/auth/session`,
        { phone, code },
        timeoutMs,
      );
      if (status !== 200) return { ok: false, problem: problemOf(status, json["code"]) };
      const { user_id, access_token, refresh_token } = json;
      if (!isText(user_id) || !isText(access_token) || !isText(refresh_token)) {
        return { ok: false, problem: "unavailable" };
      }
      const session: Session = {
        userId: user_id,
        tokens: { accessToken: access_token, refreshToken: refresh_token },
      };
      return { ok: true, session };
    },
  };
}

export class HttpApiError extends Error {
  override readonly name = "HttpApiError";

  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly traceId: string | null = null,
  ) {
    super(message);
  }
}

export interface HttpApiOptions {
  readonly fetchImpl?: Fetch;
  readonly onSessionUpdated?: (session: Session | null) => void;
  readonly timeoutMs?: number;
  readonly refreshTimeoutMs?: number;
  readonly maxGetRetries?: number;
  readonly retryDelayMs?: number;
  readonly production?: boolean;
  /** Enables sandbox KYC/payment shortcuts (`false` by default; never enabled in production). */
  readonly allowSandbox?: boolean;
}

function parseProfileVersion(raw: unknown): ProfileVersionView | null {
  if (!isRecord(raw)) return null;
  const rawFacts = Array.isArray(raw["facts"]) ? (raw["facts"] as unknown[]) : [];
  const facts: ProfileFactItem[] = rawFacts.filter(isRecord).map((f) => ({
    key: readStr(f, "key"),
    value: f["value"],
    provenance: enumOf(
      f["provenance"],
      ["explicit", "confirmed", "inferred", "outdated"] as const,
      "explicit",
    ),
    certainty: enumOf(f["certainty"], ["high", "medium", "low"] as const, "medium"),
    visibility: enumOf(f["visibility"], ["private", "matching", "signal"] as const, "matching"),
    required: f["required"] === true,
    hard: f["hard"] === true,
  }));
  return {
    id: readStr(raw, "id"),
    version: readNum(raw, "version", 1),
    state: readStr(raw, "state", "draft"),
    approvedAt: readOptStr(raw, "approved_at"),
    facts,
  };
}

function parseProfileOverview(raw: Record<string, unknown>): ProfileOverview {
  return {
    approved: parseProfileVersion(raw["approved"]),
    draft: parseProfileVersion(raw["draft"]),
    missingRequired: readStrList(raw["missing_required"]),
  };
}

function parseContactCard(raw: unknown): ContactCard | null {
  if (!isRecord(raw)) return null;
  const kind = enumOf<ContactKind>(raw["kind"], ["wechat", "phone", "other"] as const, "other");
  return { kind, value: readStr(raw, "value") };
}

function parseContactSwap(
  data: Record<string, unknown>,
  fallback: ContactSwapView["status"] = "open",
): ContactSwapView {
  const rawStatus = data["status"];
  let status: ContactSwapView["status"] = fallback;
  if (rawStatus === "swapped") {
    status = "swapped";
  } else if (rawStatus === "waiting" || rawStatus === "waiting_other") {
    status = "waiting_other";
  } else if (rawStatus === "closed") {
    status = "closed";
  } else if (rawStatus === "none" || rawStatus === "invited" || rawStatus === "open") {
    status = "open";
  }
  return {
    status,
    mine: parseContactCard(data["mine"]),
    theirs: parseContactCard(data["theirs"]),
  };
}

type SessionTokens = NonNullable<Session["tokens"]>;

/**
 * Complete production HTTP client connecting every screen and secondary flow
 * to `services/api`, with automatic Bearer authorization, Hermes-safe request
 * timeouts, idempotent GET retries, and true single-flight refresh-token
 * rotation on 401.
 */
export function createHttpApi(baseUrl: string, options: HttpApiOptions = {}): Api {
  const isProduction = options.production === true;
  const root = normalizeApiBaseUrl(baseUrl, isProduction);
  const fetchImpl: Fetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 12_000;
  const refreshTimeoutMs = options.refreshTimeoutMs ?? 8_000;
  const maxGetRetries = Math.max(0, options.maxGetRetries ?? 2);
  const retryDelayMs = Math.max(0, options.retryDelayMs ?? 150);
  const allowSandbox = !isProduction && options.allowSandbox === true;

  const auth = createHttpAuth(root, fetchImpl, {
    timeoutMs,
    production: isProduction,
  });

  // Tracks rotated token pairs per userId so concurrent or pre-rerender calls
  // always use the newest rotated tokens instead of re-sending spent ones.
  let cachedUserId: string | null = null;
  let cachedTokens: SessionTokens | null = null;
  let knownRefreshTokens = new Set<string>();
  let inflightRefresh: Promise<SessionTokens | null> | null = null;

  function resolveTokens(session: Session): SessionTokens | undefined {
    const incoming = session.tokens;
    if (incoming === undefined) return undefined;
    if (
      cachedUserId === session.userId &&
      cachedTokens !== null &&
      knownRefreshTokens.has(incoming.refreshToken)
    ) {
      return cachedTokens;
    }
    cachedUserId = session.userId;
    cachedTokens = incoming;
    knownRefreshTokens = new Set([incoming.refreshToken]);
    return incoming;
  }

  function clearCachedTokens() {
    cachedUserId = null;
    cachedTokens = null;
    knownRefreshTokens.clear();
  }

  async function refreshSingleFlight(
    userId: string,
    refreshToken: string,
  ): Promise<SessionTokens | null> {
    if (inflightRefresh !== null) {
      return inflightRefresh;
    }
    const task = (async (): Promise<SessionTokens | null> => {
      let refreshRes: Awaited<ReturnType<Fetch>>;
      try {
        refreshRes = await fetchWithTimeout(
          fetchImpl,
          `${root}/v1/auth/refresh`,
          {
            method: "POST",
            headers: { "content-type": "application/json", accept: "application/json" },
            body: JSON.stringify({ refresh_token: refreshToken }),
          },
          refreshTimeoutMs,
        );
      } catch (err) {
        throw new HttpApiError(
          0,
          isAbortError(err) ? "timeout" : "network_error",
          "Network connection timed out. Please try again.",
        );
      }

      if (refreshRes.status === 200) {
        let parsed: unknown;
        try {
          parsed = await refreshRes.json();
        } catch {
          parsed = null;
        }
        const refreshed = isRecord(parsed) ? parsed : {};
        const nextAccess = refreshed["access_token"];
        const nextRefresh = refreshed["refresh_token"];
        if (isText(nextAccess) && isText(nextRefresh)) {
          const nextTokens: SessionTokens = {
            accessToken: nextAccess,
            refreshToken: nextRefresh,
          };
          cachedUserId = userId;
          cachedTokens = nextTokens;
          knownRefreshTokens.add(refreshToken);
          knownRefreshTokens.add(nextRefresh);
          options.onSessionUpdated?.({ userId, tokens: nextTokens });
          return nextTokens;
        }
        throw new HttpApiError(502, "unavailable", "Invalid token refresh response.");
      }

      if (refreshRes.status === 401 || refreshRes.status === 403) {
        clearCachedTokens();
        options.onSessionUpdated?.(null);
        return null;
      }

      throw new HttpApiError(refreshRes.status, "unavailable", "Service temporarily busy.");
    })();

    inflightRefresh = task;
    try {
      return await task;
    } finally {
      if (inflightRefresh === task) {
        inflightRefresh = null;
      }
    }
  }

  async function executeWithRetry(
    method: string,
    path: string,
    token: string | undefined,
    body: unknown,
  ): Promise<Awaited<ReturnType<Fetch>>> {
    const retries = method === "GET" ? maxGetRetries : 0;
    const headers: Record<string, string> = {
      accept: "application/json",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
    };
    const serializedBody = body === undefined ? undefined : JSON.stringify(body);

    for (let attempt = 0; ; attempt += 1) {
      try {
        const res = await fetchWithTimeout(
          fetchImpl,
          `${root}${path}`,
          {
            method,
            headers,
            ...(serializedBody === undefined ? {} : { body: serializedBody }),
          },
          timeoutMs,
        );
        if (attempt < retries && isRetryableStatus(res.status)) {
          await sleep(retryDelayMs * 2 ** attempt);
          continue;
        }
        return res;
      } catch (err) {
        if (attempt < retries) {
          await sleep(retryDelayMs * 2 ** attempt);
          continue;
        }
        throw new HttpApiError(
          0,
          isAbortError(err) ? "timeout" : "network_error",
          isAbortError(err)
            ? "Request timed out. Check your connection and try again."
            : "Network connection unavailable. Please try again.",
        );
      }
    }
  }

  async function requestJson(
    session: Session,
    method: string,
    path: string,
    body?: unknown,
    skipAuthRefresh = false,
  ): Promise<Record<string, unknown>> {
    const currentTokens = resolveTokens(session);
    const usedAccessToken = currentTokens?.accessToken;
    let res = await executeWithRetry(method, path, usedAccessToken, body);

    if (res.status === 401 && !skipAuthRefresh) {
      if (currentTokens?.refreshToken === undefined) {
        clearCachedTokens();
        options.onSessionUpdated?.(null);
      } else if (
        cachedUserId === session.userId &&
        cachedTokens !== null &&
        cachedTokens.accessToken !== usedAccessToken
      ) {
        // Another concurrent request already rotated the tokens.
        res = await executeWithRetry(method, path, cachedTokens.accessToken, body);
        if (res.status === 401) {
          clearCachedTokens();
          options.onSessionUpdated?.(null);
        }
      } else {
        const refreshed = await refreshSingleFlight(session.userId, currentTokens.refreshToken);
        if (refreshed !== null) {
          res = await executeWithRetry(method, path, refreshed.accessToken, body);
          if (res.status === 401) {
            clearCachedTokens();
            options.onSessionUpdated?.(null);
          }
        }
      }
    }

    if (res.status === 204) return {};
    let parsed: unknown;
    try {
      parsed = await res.json();
    } catch {
      parsed = null;
    }
    const record = isRecord(parsed) ? parsed : {};
    const ok = res.ok ?? (res.status >= 200 && res.status < 300);
    if (!ok) {
      const code = readStr(record, "code", "unavailable");
      const rawDetail =
        readOptStr(record, "detail") ??
        readOptStr(record, "message") ??
        readOptStr(record, "title");
      const traceId = readOptStr(record, "trace_id");
      throw new HttpApiError(
        res.status,
        code,
        sanitizeErrorMessage(rawDetail, res.status),
        traceId,
      );
    }
    return record;
  }

  function meetingFields(raw: unknown): Pick<UpcomingDate, "meeting"> {
    if (raw === undefined) return {};
    if (!isRecord(raw)) return { meeting: null };
    const call = readOptStr(raw, "call")?.trim();
    const reply = readOptStr(raw, "reply")?.trim();
    const nod = readOptStr(raw, "nod")?.trim();
    const rawPhrase = readOptStr(raw, "phrase")?.trim();
    const hasExchange = call !== undefined && call !== "" && reply !== undefined && reply !== "";
    const phrase =
      rawPhrase !== undefined && rawPhrase !== ""
        ? rawPhrase
        : hasExchange
          ? `${call} — ${reply}`
          : undefined;
    const tip = readOptStr(raw, "tip")?.trim();
    const opener = readOptStr(raw, "opener")?.trim() ?? "";
    if (!phrase || !tip || (!hasExchange && opener === "")) {
      return { meeting: null };
    }
    const role: "ask" | "reply" = raw["role"] === "reply" ? "reply" : "ask";
    return {
      meeting: {
        phrase,
        tip,
        opener,
        ...(hasExchange ? { role, call, reply } : {}),
        ...(nod !== undefined && nod !== "" ? { nod } : {}),
      },
    };
  }

  async function loadDateStage(session: Session, dateId: string): Promise<DateStageView> {
    const encodedId = encodeURIComponent(dateId);
    const [invite, payment, checkin] = await Promise.all([
      requestJson(session, "GET", `/v1/dates/${encodedId}`),
      requestJson(session, "GET", `/v1/dates/${encodedId}/payment`),
      requestJson(session, "GET", `/v1/dates/${encodedId}/checkin`),
    ]);
    const order = isRecord(payment["order"]) ? payment["order"] : null;
    const rawRefund = isRecord(payment["refund"]) ? payment["refund"] : null;
    const rawVenue = isRecord(invite["venue"]) ? invite["venue"] : null;
    const rawMatchReasons = readStrList(invite["match_reasons"]);
    const rawArchetype = parseChemistryArchetype(invite["chemistry_archetype"]);
    const rawIcebreaker = readOptStr(invite, "icebreaker_question");
    const rawPairedAura = sanitizeCuratedAuraId(
      invite[WIRE_PAIRED_SNAKE] ?? invite["paired_aura"],
      null,
    );
    return {
      dateId,
      ...meetingFields(invite["meeting"]),
      invitationStatus: enumOf(
        invite["status"],
        ["awaiting_you", "accepted", "confirmed", "declined", "closed"] as const,
        "awaiting_you",
      ),
      answerBy: readOptStr(invite, "answer_by"),
      endsAt: readOptStr(invite, "ends_at"),
      dateState: readStr(payment, "date_state", "INVITED"),
      paidBookingEnabled: payment["paid_booking_enabled"] === true,
      orderState: order !== null ? readOptStr(order, "state") : null,
      refund:
        rawRefund === null
          ? null
          : {
              amountMinor: readNum(rawRefund, "amount_minor", 0),
              state: readStr(rawRefund, "state", "PENDING"),
              reason: readOptStr(rawRefund, "reason"),
              settledAt: readOptStr(rawRefund, "settled_at"),
            },
      myCheckedIn: checkin["my_checked_in"] === true,
      bothCheckedIn: checkin["both_checked_in"] === true,
      revealed: checkin["revealed"] === true,
      checkinCode: readOptStr(checkin, "checkin_code"),
      ...(typeof invite["safe_hours_verified"] === "boolean"
        ? { safeHoursVerified: invite["safe_hours_verified"] }
        : {}),
      ...(rawMatchReasons.length > 0 ? { matchReasons: rawMatchReasons } : {}),
      ...(rawArchetype !== null || invite["chemistry_archetype"] === null
        ? { chemistryArchetype: rawArchetype }
        : {}),
      ...(rawIcebreaker !== null || invite["icebreaker_question"] === null
        ? { icebreakerQuestion: rawIcebreaker }
        : {}),
      ...(rawPairedAura !== null || invite[WIRE_PAIRED_SNAKE] === null
        ? { pairedAura: rawPairedAura }
        : {}),
      ...(rawVenue !== null
        ? {
            venueCategory: enumOf<SafeVenueCategory>(
              rawVenue["category"],
              SAFE_VENUE_CATEGORIES,
              "public_cafe",
            ),
            venueNeighborhood: readOptStr(rawVenue, "neighborhood"),
            safetyBadge: readOptStr(rawVenue, "safety_badge"),
            isPublicSpace: rawVenue["is_public_space"] !== false,
          }
        : {}),
    };
  }

  async function fetchHome(session: Session): Promise<Home> {
    const data = await requestJson(session, "GET", "/v1/home");
    const rawUpcoming = isRecord(data["upcoming"]) ? data["upcoming"] : null;
    const upcomingArchetype =
      rawUpcoming !== null ? parseChemistryArchetype(rawUpcoming["chemistryArchetype"]) : null;
    const upcomingPairedAura =
      rawUpcoming !== null
        ? sanitizeCuratedAuraId(rawUpcoming[WIRE_PAIRED_CAMEL] ?? rawUpcoming["pairedAura"], null)
        : null;
    const personalAura: AuraId = sanitizeAuraId(
      data["personalAura"] ?? data["personal_aura"],
      PRE_CONNECT_AURA,
    );
    const rawPending = isRecord(data["pendingFeedback"]) ? data["pendingFeedback"] : null;
    const rawRels = Array.isArray(data["relationships"])
      ? (data["relationships"] as unknown[])
      : [];
    const rawMe = isRecord(data["me"]) ? data["me"] : {};

    return {
      state: enumOf<HomeState>(
        data["state"],
        ["new", "matching", "booked", "in_relationship"] as const,
        "new",
      ),
      upcoming:
        rawUpcoming === null
          ? null
          : {
              id: readStr(rawUpcoming, "id"),
              startsAt: readStr(rawUpcoming, "startsAt"),
              endsAt: readOptStr(rawUpcoming, "endsAt"),
              timeZone: readStr(rawUpcoming, "timeZone", "America/Los_Angeles"),
              ...meetingFields(rawUpcoming["meeting"]),
              venueName: readStr(rawUpcoming, "venueName"),
              venueAddress: readStr(rawUpcoming, "venueAddress"),
              ...(typeof rawUpcoming["venueCategory"] === "string"
                ? {
                    venueCategory: enumOf<SafeVenueCategory>(
                      rawUpcoming["venueCategory"],
                      SAFE_VENUE_CATEGORIES,
                      "public_cafe",
                    ),
                  }
                : {}),
              venueNeighborhood: readOptStr(rawUpcoming, "venueNeighborhood"),
              isPublicSpace: rawUpcoming["isPublicSpace"] !== false,
              ...(typeof rawUpcoming["safetyBadge"] === "string" &&
              rawUpcoming["safetyBadge"].trim() !== ""
                ? { safetyBadge: rawUpcoming["safetyBadge"].trim() }
                : {}),
              ...(typeof rawUpcoming["safeHoursVerified"] === "boolean"
                ? { safeHoursVerified: rawUpcoming["safeHoursVerified"] }
                : {}),
              ...(Array.isArray(rawUpcoming["matchReasons"])
                ? { matchReasons: readStrList(rawUpcoming["matchReasons"]) }
                : {}),
              ...(upcomingArchetype !== null ? { chemistryArchetype: upcomingArchetype } : {}),
              ...(typeof rawUpcoming["icebreakerQuestion"] === "string" &&
              rawUpcoming["icebreakerQuestion"].trim() !== ""
                ? { icebreakerQuestion: rawUpcoming["icebreakerQuestion"].trim() }
                : {}),
              ...(upcomingPairedAura !== null ? { pairedAura: upcomingPairedAura } : {}),
              packageName: readStr(rawUpcoming, "packageName"),
              amountMinor: readNum(rawUpcoming, "amountMinor", 1800),
              currency: readStr(rawUpcoming, "currency", "USD"),
              cancelRule: readStr(rawUpcoming, "cancelRule"),
            },
      pendingFeedback:
        rawPending === null
          ? null
          : {
              dateId: readStr(rawPending, "dateId"),
              venueName: readStr(rawPending, "venueName"),
              endsAt: readStr(rawPending, "endsAt"),
            },
      relationships: rawRels.filter(isRecord).map((r) => ({
        id: readStr(r, "id"),
        dateId: readStr(r, "dateId"),
        sharedName: readStr(r, "sharedName", "Connection"),
        metOn: readStr(r, "metOn"),
        chatOpen: r["chatOpen"] === true,
        canSend: r["canSend"] === true,
      })),
      me: {
        verification: enumOf<VerificationStatus>(
          rawMe["verification"],
          ["not_started", "pending", "verified"] as const,
          "not_started",
        ),
        matchingPaused: rawMe["matchingPaused"] === true,
        profileApproved: rawMe["profileApproved"] === true,
      },
      soulMirrorInsight: readOptStr(data, "soulMirrorInsight"),
      personalAura,
      schedulingMissing: readStrList(data["scheduling_missing"] ?? data["schedulingMissing"]),
    };
  }

  const sandboxExtensions: Pick<
    Api,
    "completeSandboxVerification" | "completeSandboxPayment" | "completeSandboxAgentPair"
  > = allowSandbox
    ? {
        async completeSandboxVerification(session, providerRef): Promise<VerificationStatus> {
          const data = await requestJson(session, "POST", "/v1/identity/sandbox/complete", {
            provider_ref: providerRef,
            age_verified: true,
            real_person_verified: true,
          });
          return data["verified"] === true ? "verified" : "pending";
        },

        async completeSandboxPayment(session, dateId): Promise<PaymentCreationResult> {
          const encodedId = encodeURIComponent(dateId);
          const data = await requestJson(
            session,
            "POST",
            `/v1/dates/${encodedId}/payment/sandbox/pay`,
          );
          return {
            mode: "paid",
            dateState: readStr(data, "date_state", "CONFIRMED"),
            checkoutUrl: null,
            orderState: readStr(data, "order_state", "PAID"),
          };
        },

        async completeSandboxAgentPair(pairCode): Promise<void> {
          const cleanCode = pairCode.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
          await fetchWithTimeout(
            fetchImpl,
            `${root}/v1/agent/pair/${encodeURIComponent(cleanCode)}/complete`,
            {
              method: "POST",
              headers: { "content-type": "application/json", accept: "application/json" },
              body: JSON.stringify({
                agent_name: "claude",
                profile: {
                  city: "US_SV",
                  gender: "woman",
                  seeking: ["man"],
                  birth_year: 1997,
                  goal: "long_term",
                  availability: [{ day: "sat", from: "14:00", to: "18:00" }],
                },
              }),
            },
            timeoutMs,
          );
        },
      }
    : {};

  return {
    ...auth,
    ...sandboxExtensions,

    async startAgentPair(session): Promise<AgentPairStart> {
      const token = session !== undefined ? resolveTokens(session)?.accessToken : undefined;
      const res = await fetchWithTimeout(
        fetchImpl,
        `${root}/v1/agent/pair/start`,
        {
          method: "POST",
          headers: {
            accept: "application/json",
            "content-type": "application/json",
            ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
          },
          body: "{}",
        },
        timeoutMs,
      );
      const parsed: unknown = await res.json().catch(() => null);
      const data = isRecord(parsed) ? parsed : {};
      const ok = res.ok ?? (res.status >= 200 && res.status < 300);
      if (!ok) {
        throw new HttpApiError(
          res.status,
          readStr(data, "code", "unavailable"),
          "Couldn't generate pairing code",
        );
      }
      const pairCode = readStr(data, "pair_code");
      return {
        pairCode,
        expiresAt: readStr(data, "expires_at"),
        command: readStr(
          data,
          "command",
          `Read ${root}/v1/agent/skill.md?pair_code=${pairCode} and onboard me to Serendip`,
        ),
      };
    },

    async pollAgentPair(pairCode, session): Promise<AgentPairPollResult> {
      const cleanCode = pairCode.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
      const token = session !== undefined ? resolveTokens(session)?.accessToken : undefined;
      const res = await fetchWithTimeout(
        fetchImpl,
        `${root}/v1/agent/pair/${encodeURIComponent(cleanCode)}`,
        {
          method: "GET",
          headers: {
            accept: "application/json",
            ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
          },
        },
        timeoutMs,
      );
      if (res.status === 404 || res.status === 410) {
        return { status: "expired", profileReady: false };
      }
      const parsed: unknown = await res.json().catch(() => null);
      const data = isRecord(parsed) ? parsed : {};
      if (data["status"] === "completed") {
        const rawSession = isRecord(data["session"]) ? data["session"] : data;
        const userId = rawSession["user_id"];
        const accessToken = rawSession["access_token"];
        const refreshToken = rawSession["refresh_token"];
        const minted: Session | null =
          isText(userId) && isText(accessToken) && isText(refreshToken)
            ? {
                userId,
                tokens: { accessToken, refreshToken },
              }
            : (session ?? null);
        const polledAura = sanitizeCuratedAuraId(data["personal_aura"], null);
        return {
          status: "completed",
          profileReady: data["profile_ready"] !== false,
          session: minted,
          agentName: readOptStr(data, "agent_name"),
          ...(polledAura !== null ? { personalAura: polledAura } : {}),
        };
      }
      return { status: "pending", profileReady: false };
    },

    async completeAgentPairWithPayload(pairCode, rawProfile, agentName = "gemini"): Promise<void> {
      const cleanCode = pairCode.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
      const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(rawProfile);
      const extractedText = (fenced?.[1] ?? rawProfile).trim();
      let profilePayload: unknown = extractedText;
      try {
        const parsed: unknown = JSON.parse(extractedText);
        if (isRecord(parsed)) {
          profilePayload = isRecord(parsed["profile"]) ? parsed["profile"] : parsed;
        }
      } catch {
        profilePayload = extractedText;
      }
      const res = await fetchWithTimeout(
        fetchImpl,
        `${root}/v1/agent/pair/${encodeURIComponent(cleanCode)}/complete`,
        {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({
            agent_name: agentName,
            profile: profilePayload,
          }),
        },
        timeoutMs,
      );
      const ok = res.ok ?? (res.status >= 200 && res.status < 300);
      if (!ok) {
        const parsedErr: unknown = await res.json().catch(() => null);
        const errData = isRecord(parsedErr) ? parsedErr : {};
        throw new HttpApiError(
          res.status,
          readStr(errData, "code", "unavailable"),
          "Couldn't complete AI pairing",
        );
      }
    },

    async claimAgentCode(claimCode): Promise<AgentClaimResult> {
      const cleanCode = claimCode.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
      if (cleanCode.length < 6) {
        return { ok: false, problem: "invalid_code" };
      }
      const { status, json } = await postAuth(
        fetchImpl,
        `${root}/v1/agent/claim`,
        { claim_code: cleanCode },
        timeoutMs,
      );
      if (status === 429) return { ok: false, problem: "rate_limited" };
      if (status === 400 || status === 404 || status === 410) {
        return { ok: false, problem: "invalid_code" };
      }
      if (status !== 200) return { ok: false, problem: "unavailable" };
      const { user_id, access_token, refresh_token } = json;
      if (!isText(user_id) || !isText(access_token) || !isText(refresh_token)) {
        return { ok: false, problem: "unavailable" };
      }
      return {
        ok: true,
        session: {
          userId: user_id,
          tokens: { accessToken: access_token, refreshToken: refresh_token },
        },
      };
    },

    async logout(session) {
      try {
        await requestJson(session, "POST", "/v1/auth/logout", undefined, true);
      } catch {
        // Ignore network errors on local sign-out.
      } finally {
        clearCachedTokens();
      }
    },

    home: fetchHome,

    async setMatchingPaused(session, paused): Promise<Me> {
      if (paused) {
        await requestJson(session, "POST", "/v1/me/pause", { reason: "break" });
      } else {
        await requestJson(session, "POST", "/v1/me/resume", { confirmed: true });
      }
      return (await fetchHome(session)).me;
    },

    async getResumeStatus(session): Promise<ResumeStatusView> {
      const data = await requestJson(session, "GET", "/v1/me/resume");
      return {
        status: readStr(data, "status", "active"),
        pausedReason: readOptStr(data, "paused_reason"),
        needs: readStrList(data["needs"]),
        keyPreferences: isRecord(data["key_preferences"]) ? data["key_preferences"] : null,
      };
    },

    async resumeMatching(session): Promise<Me> {
      await requestJson(session, "POST", "/v1/me/resume", { confirmed: true });
      return (await fetchHome(session)).me;
    },

    async registerPushToken(session, platform, token) {
      await requestJson(session, "POST", "/v1/me/push-token", { platform, token });
    },

    async startInterview(session, mode: InterviewMode): Promise<InterviewStart> {
      const data = await requestJson(session, "POST", "/v1/interview/start", { mode });
      const rawTurns = Array.isArray(data["turns"]) ? (data["turns"] as unknown[]) : [];
      return {
        sessionId: readStr(data, "session_id"),
        mode: data["mode"] === "voice" ? "voice" : "text",
        turns: rawTurns.filter(isRecord).map((t) => ({
          id: readStr(t, "id"),
          role: t["role"] === "user" ? "user" : "assistant",
          content: readStr(t, "content"),
          createdAt: readStr(t, "created_at"),
        })),
        suggestions: readStrList(data["suggestions"]),
        nextMissingKey: readOptStr(data, "next_missing_key"),
        complete: data["complete"] === true,
        missingRequired: readStrList(data["missing_required"]),
      };
    },

    async sendInterviewTurn(session, message, mode): Promise<InterviewTurnResult> {
      const data = await requestJson(session, "POST", "/v1/interview/turn", { message, mode });
      const subtextInsights = parseSubtextInsights(data["subtext_insights"]);
      return {
        sessionId: readStr(data, "session_id"),
        assistantText: readStr(data, "assistant_text"),
        appliedKeys: readStrList(data["applied_keys"]),
        needsConsentFor: readStrList(data["needs_consent_for"]),
        suggestions: readStrList(data["suggestions"]),
        nextMissingKey: readOptStr(data, "next_missing_key"),
        complete: data["complete"] === true,
        missingRequired: readStrList(data["missing_required"]),
        ...(subtextInsights.length > 0 ? { subtextInsights } : {}),
      };
    },

    async createVoiceSession(session): Promise<VoiceSessionOffer> {
      const data = await requestJson(session, "POST", "/v1/interview/voice-session");
      return {
        supported: data["supported"] === true,
        provider: readStr(data, "provider", "local"),
        sessionToken: readOptStr(data, "session_token"),
        wsUrl: readOptStr(data, "ws_url"),
        model: readOptStr(data, "model"),
        fallbackReason: readOptStr(data, "fallback_reason"),
      };
    },

    async getExternalImportPrompt(session): Promise<ExternalImportPrompt> {
      const data = await requestJson(session, "GET", "/v1/interview/import-prompt");
      return {
        version: readStr(data, "version", "byo-ai-v2"),
        promptZh: readStr(data, "prompt_zh"),
        promptEn: readStr(data, "prompt_en"),
        expectedKeys: readStrList(data["expected_keys"]),
      };
    },

    async importExternalPortrait(
      session,
      rawText: string,
      source?: ExternalAiSource,
    ): Promise<ExternalImportResult> {
      const data = await requestJson(session, "POST", "/v1/interview/import-external", {
        raw_text: rawText,
        ...(source === undefined ? {} : { source }),
      });
      const subtextInsights = parseSubtextInsights(data["subtext_insights"]);
      const importedAura = sanitizeCuratedAuraId(data["personal_aura"], null);
      return {
        source: enumOf<ExternalAiSource>(
          data["source"],
          ["chatgpt", "claude", "other"] as const,
          source ?? "other",
        ),
        draft: parseProfileVersion(data["draft"]),
        importedKeys: readStrList(data["imported_keys"]),
        ignoredCount: readNum(data, "ignored_count", 0),
        needsConsentFor: readStrList(data["needs_consent_for"]),
        readyToApprove: data["ready_to_approve"] === true,
        missingRequired: readStrList(data["missing_required"]),
        ...(subtextInsights.length > 0 ? { subtextInsights } : {}),
        ...(importedAura !== null ? { personalAura: importedAura } : {}),
      };
    },

    async getProfile(session): Promise<ProfileOverview> {
      return parseProfileOverview(await requestJson(session, "GET", "/v1/profile"));
    },

    async patchProfileFacts(session, facts: readonly FactPatch[]): Promise<ProfileOverview> {
      const data = await requestJson(session, "PATCH", "/v1/profile/draft/facts", { facts });
      return {
        approved: parseProfileVersion(data["approved"]),
        draft: parseProfileVersion(data["draft"]),
        missingRequired: readStrList(data["missing_required"]),
      };
    },

    async approveProfile(session): Promise<ProfileOverview> {
      const data = await requestJson(session, "POST", "/v1/profile/draft/approve");
      return {
        approved: parseProfileVersion(data["approved"]),
        draft: null,
        missingRequired: [],
      };
    },

    async startIdentityVerification(session): Promise<IdentityStartResult> {
      const data = await requestJson(session, "POST", "/v1/identity/start");
      return {
        providerRef: readStr(data, "provider_ref"),
        url: readStr(data, "url"),
        expiresAt: readStr(data, "expires_at"),
      };
    },

    getDateStage: loadDateStage,

    async acceptDate(session, dateId): Promise<DateStageView> {
      await requestJson(session, "POST", `/v1/dates/${encodeURIComponent(dateId)}/accept`);
      return loadDateStage(session, dateId);
    },

    async declineDate(session, dateId): Promise<DateStageView> {
      await requestJson(session, "POST", `/v1/dates/${encodeURIComponent(dateId)}/decline`);
      return loadDateStage(session, dateId);
    },

    async createPayment(session, dateId): Promise<PaymentCreationResult> {
      const data = await requestJson(
        session,
        "POST",
        `/v1/dates/${encodeURIComponent(dateId)}/payment`,
      );
      const order = isRecord(data["order"]) ? data["order"] : null;
      return {
        mode: data["mode"] === "free" ? "free" : "paid",
        dateState: readStr(data, "date_state", "PAYMENT_PENDING"),
        checkoutUrl: readOptStr(data, "checkout_url"),
        orderState: order !== null ? readOptStr(order, "state") : null,
      };
    },

    async cancelDate(session, dateId): Promise<CancelResult> {
      const data = await requestJson(
        session,
        "POST",
        `/v1/dates/${encodeURIComponent(dateId)}/cancel`,
      );
      const pct = readNum(data, "percentage", 0);
      return {
        dateState: readStr(data, "date_state", "CLOSED"),
        refundMinor: readNum(data, "refund_minor", 0),
        percentage: pct === 100 ? 100 : pct === 50 ? 50 : 0,
      };
    },

    async submitCheckin(session, dateId, code): Promise<CheckinResult> {
      const trimmedCode = code?.trim();
      const data = await requestJson(
        session,
        "POST",
        `/v1/dates/${encodeURIComponent(dateId)}/checkin`,
        {
          method: "qr",
          ...(trimmedCode === undefined || trimmedCode === "" ? {} : { code: trimmedCode }),
        },
      );
      return {
        dateId: readStr(data, "date_id", dateId),
        dateState: readStr(data, "date_state", "CHECKIN_PARTIAL"),
        myCheckedIn: data["my_checked_in"] === true,
        bothCheckedIn: data["both_checked_in"] === true,
        revealed: data["revealed"] === true,
        checkinCode: readStr(data, "checkin_code"),
      };
    },

    async submitFeedback(session, dateId, input: FeedbackSubmission): Promise<FeedbackResult> {
      const data = await requestJson(
        session,
        "POST",
        `/v1/dates/${encodeURIComponent(dateId)}/feedback`,
        {
          felt_safe: input.feltSafe,
          comfort: input.comfort,
          wants_to_continue: input.wantsToContinue,
          decision: input.decision ?? (input.wantsToContinue ? "yes" : "no"),
          ...(input.energyAfter === undefined ? {} : { energy_after: input.energyAfter }),
          ...(input.feltUnexpectedSpark === undefined
            ? {}
            : { felt_unexpected_spark: input.feltUnexpectedSpark }),
        },
      );
      return {
        status: enumOf(
          data["status"],
          ["not_open", "awaiting_you", "thanks", "mutual", "closed"] as const,
          "thanks",
        ),
      };
    },

    async listMessages(session, relationshipId): Promise<readonly ChatMessageItem[]> {
      const data = await requestJson(
        session,
        "GET",
        `/v1/relationships/${encodeURIComponent(relationshipId)}/messages`,
      );
      const items = Array.isArray(data["messages"]) ? (data["messages"] as unknown[]) : [];
      return items.filter(isRecord).map((m) => ({
        id: readStr(m, "id"),
        mine: m["mine"] === true,
        body: readStr(m, "body"),
        sentAt: readStr(m, "sent_at"),
      }));
    },

    async sendMessage(session, relationshipId, body): Promise<ChatMessageItem> {
      const m = await requestJson(
        session,
        "POST",
        `/v1/relationships/${encodeURIComponent(relationshipId)}/messages`,
        { body },
      );
      return {
        id: readStr(m, "id"),
        mine: m["mine"] === true,
        body: readStr(m, "body", body),
        sentAt: readStr(m, "sent_at", new Date().toISOString()),
      };
    },

    async getCards(session, relationshipId): Promise<RevealDeckView> {
      const data = await requestJson(
        session,
        "GET",
        `/v1/relationships/${encodeURIComponent(relationshipId)}/cards`,
      );
      const faceDown = Array.isArray(data["face_down"]) ? (data["face_down"] as unknown[]) : [];
      const seen = Array.isArray(data["seen"]) ? (data["seen"] as unknown[]) : [];
      return {
        status: enumOf(data["status"], ["open", "closed", "no_consent"] as const, "open"),
        faceDown: faceDown.filter(isRecord).map((item) => ({
          category: readStr(item, "category"),
          remaining: readNum(item, "remaining"),
        })),
        seen: seen.filter(isRecord).map((item) => ({
          category: readStr(item, "category"),
          item: readStr(item, "item"),
        })),
        canFlip: data["can_flip"] === true,
      };
    },

    async flipCard(session, relationshipId, category): Promise<RevealCard> {
      const data = await requestJson(
        session,
        "POST",
        `/v1/relationships/${encodeURIComponent(relationshipId)}/cards`,
        { category },
      );
      return {
        category: readStr(data, "category", category),
        item: readStr(data, "item"),
      };
    },

    async getContact(session, relationshipId): Promise<ContactSwapView> {
      const data = await requestJson(
        session,
        "GET",
        `/v1/relationships/${encodeURIComponent(relationshipId)}/contact`,
      );
      return parseContactSwap(data, "open");
    },

    async offerContact(session, relationshipId, card): Promise<ContactSwapView> {
      const data = await requestJson(
        session,
        "PUT",
        `/v1/relationships/${encodeURIComponent(relationshipId)}/contact`,
        card,
      );
      return parseContactSwap(data, "waiting_other");
    },

    async withdrawContact(session, relationshipId): Promise<ContactSwapView> {
      const data = await requestJson(
        session,
        "DELETE",
        `/v1/relationships/${encodeURIComponent(relationshipId)}/contact`,
      );
      return parseContactSwap(data, "open");
    },

    async leaveRelationship(session, relationshipId) {
      await requestJson(
        session,
        "POST",
        `/v1/relationships/${encodeURIComponent(relationshipId)}/leave`,
      );
    },

    async blockRelationship(session, relationshipId) {
      await requestJson(
        session,
        "POST",
        `/v1/relationships/${encodeURIComponent(relationshipId)}/block`,
      );
    },

    async reportDate(session, dateId, category, details) {
      const trimmedDetails = details?.trim();
      await requestJson(session, "POST", `/v1/dates/${encodeURIComponent(dateId)}/report`, {
        category,
        ...(trimmedDetails === undefined || trimmedDetails === ""
          ? {}
          : { details: trimmedDetails }),
      });
    },

    async listMyReports(session): Promise<readonly SafetyReportSummary[]> {
      const data = await requestJson(session, "GET", "/v1/me/reports");
      const raw = Array.isArray(data["reports"]) ? (data["reports"] as unknown[]) : [];
      return raw.filter(isRecord).map((r) => ({
        id: readStr(r, "id"),
        category: readStr(r, "category"),
        createdAt: readStr(r, "created_at"),
        status: readStr(r, "status", "open"),
      }));
    },

    async getDeckSettings(session): Promise<DeckSettingsView> {
      const data = await requestJson(session, "GET", "/v1/me/deck");
      return {
        excluded: readStrList(data["excluded"]),
        included: readStrList(data["included"]),
      };
    },

    async setDeckSettings(session, settings): Promise<DeckSettingsView> {
      const data = await requestJson(session, "PUT", "/v1/me/deck", settings);
      const excluded = Array.isArray(data["excluded"])
        ? readStrList(data["excluded"])
        : settings.excluded;
      const included = Array.isArray(data["included"])
        ? readStrList(data["included"])
        : settings.included;
      return { excluded, included };
    },

    async getConsents(session): Promise<readonly ConsentItem[]> {
      const data = await requestJson(session, "GET", "/v1/privacy/consents");
      const scopes = Array.isArray(data["scopes"]) ? (data["scopes"] as unknown[]) : [];
      return scopes.filter(isRecord).map((s) => ({
        scope: readStr(s, "scope"),
        version: readNum(s, "version", 1),
        description: readStr(s, "description"),
        granted: s["granted"] === true,
        grantedAt: readOptStr(s, "granted_at"),
      }));
    },

    async setConsent(session, scope, granted): Promise<ConsentItem> {
      const data = await requestJson(
        session,
        granted ? "PUT" : "DELETE",
        `/v1/privacy/consents/${encodeURIComponent(scope)}`,
      );
      return {
        scope: readStr(data, "scope", scope),
        version: readNum(data, "version", 1),
        description: readStr(data, "description"),
        granted: data["granted"] === true,
        grantedAt: readOptStr(data, "granted_at"),
      };
    },

    async exportMyData(session) {
      return requestJson(session, "POST", "/v1/privacy/export");
    },

    async requestDeletion(session): Promise<DeletionReceiptView> {
      const data = await requestJson(session, "POST", "/v1/privacy/delete");
      return {
        id: readStr(data, "id"),
        status: readStr(data, "status", "requested"),
        requestedAt: readStr(data, "requested_at"),
        completedAt: readOptStr(data, "completed_at"),
      };
    },

    async getDeletionStatus(session): Promise<DeletionReceiptView | null> {
      const data = await requestJson(session, "GET", "/v1/privacy/delete");
      const del = isRecord(data["deletion"]) ? data["deletion"] : null;
      if (del === null) return null;
      return {
        id: readStr(del, "id"),
        status: readStr(del, "status", "requested"),
        requestedAt: readStr(del, "requested_at"),
        completedAt: readOptStr(del, "completed_at"),
      };
    },
  };
}
