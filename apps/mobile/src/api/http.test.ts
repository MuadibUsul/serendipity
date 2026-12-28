import { describe, expect, it, vi } from "vitest";

import type { Session } from "../shell/state";
import {
  ApiConfigError,
  HttpApiError,
  createHttpApi,
  createHttpAuth,
  normalizeApiBaseUrl,
  resolveApiRuntimeConfig,
} from "./http";
import type { Fetch } from "./http";
import { createMockApi } from "./mock";

/** A fetch that answers with `status` and `body`, and records what it was asked. */
function fakeFetch(status: number, body: unknown, broken = false) {
  const calls: { url: string; body: unknown }[] = [];
  const impl: Fetch = (url, init) => {
    calls.push({ url, body: JSON.parse(init.body ?? "{}") });
    return Promise.resolve({
      status,
      json: () => (broken ? Promise.reject(new Error("not json")) : Promise.resolve(body)),
    });
  };
  return { impl, calls };
}

describe("createHttpAuth", () => {
  it("asks for a code at the API, trimming a trailing slash", async () => {
    const { impl, calls } = fakeFetch(202, { resend_after_s: 60 });
    expect(await createHttpAuth("http://api.test/", impl).requestCode("13800000000")).toEqual({
      ok: true,
    });
    expect(calls).toEqual([
      { url: "http://api.test/v1/auth/code", body: { phone: "13800000000" } },
    ]);
  });

  it.each([
    [400, { code: "invalid_request" }, "invalid_phone"],
    [429, { code: "rate_limited" }, "rate_limited"],
    [503, { code: "unavailable" }, "unavailable"],
    [500, {}, "unavailable"],
  ])("maps %i on a code request to %s", async (status, body, problem) => {
    const { impl } = fakeFetch(status, body);
    expect(await createHttpAuth("http://api.test", impl).requestCode("1")).toEqual({
      ok: false,
      problem,
    });
  });

  it("signs in and keeps the session's tokens", async () => {
    const { impl, calls } = fakeFetch(200, {
      user_id: "u-1",
      new_account: true,
      access_token: "sa_x",
      refresh_token: "sr_y",
    });
    expect(await createHttpAuth("http://api.test", impl).signIn("13800000000", "000000")).toEqual({
      ok: true,
      session: { userId: "u-1", tokens: { accessToken: "sa_x", refreshToken: "sr_y" } },
    });
    expect(calls[0]?.body).toEqual({ phone: "13800000000", code: "000000" });
  });

  it.each([
    [400, { code: "invalid_code" }, "invalid_code"],
    [400, { code: "invalid_request" }, "invalid_phone"],
    [429, {}, "rate_limited"],
    [200, { user_id: "u-1" }, "unavailable"],
  ])("maps %i %j on sign-in to %s", async (status, body, problem) => {
    const { impl } = fakeFetch(status, body);
    expect(await createHttpAuth("http://api.test", impl).signIn("1", "2")).toEqual({
      ok: false,
      problem,
    });
  });

  it("treats a body that is not JSON as unavailable", async () => {
    const { impl } = fakeFetch(502, null, true);
    expect(await createHttpAuth("http://api.test", impl).requestCode("1")).toEqual({
      ok: false,
      problem: "unavailable",
    });
  });

  it("catches network rejections cleanly as unavailable", async () => {
    const failingFetch: Fetch = () => Promise.reject(new TypeError("Failed to fetch"));
    expect(
      await createHttpAuth("https://api.meetserendip.com", failingFetch).requestCode("13800000000"),
    ).toEqual({
      ok: false,
      problem: "unavailable",
    });
    expect(
      await createHttpAuth("https://api.meetserendip.com", failingFetch).signIn(
        "13800000000",
        "123456",
      ),
    ).toEqual({
      ok: false,
      problem: "unavailable",
    });
  });
});

describe("resolveApiRuntimeConfig & production safety", () => {
  it("refuses missing EXPO_PUBLIC_API_URL in production and preview builds", () => {
    expect(() => resolveApiRuntimeConfig({ EXPO_PUBLIC_APP_ENV: "production" }, false)).toThrow(
      ApiConfigError,
    );
    expect(() => resolveApiRuntimeConfig({ EXPO_PUBLIC_APP_ENV: "preview" }, false)).toThrow(
      ApiConfigError,
    );
    expect(() => resolveApiRuntimeConfig({}, false)).toThrow(ApiConfigError);
  });

  it.each([
    "http://api.meetserendip.com",
    "https://localhost:4000",
    "https://127.0.0.1:4000",
    "https://0.0.0.0:4000",
    "https://192.168.1.20:4000",
    "https://10.0.0.5:4000",
    "https://api.serendip.local",
    "https://pay.sandbox.invalid",
  ])("refuses insecure or local URL %s in production", (badUrl) => {
    expect(() => normalizeApiBaseUrl(badUrl, true)).toThrow(ApiConfigError);
    expect(() =>
      resolveApiRuntimeConfig(
        { EXPO_PUBLIC_APP_ENV: "production", EXPO_PUBLIC_API_URL: badUrl },
        false,
      ),
    ).toThrow(ApiConfigError);
  });

  it("never enables sandbox shortcuts in production even if EXPO_PUBLIC_ALLOW_SANDBOX=true", () => {
    const cfg = resolveApiRuntimeConfig(
      {
        EXPO_PUBLIC_APP_ENV: "production",
        EXPO_PUBLIC_API_URL: "https://api.meetserendip.com/",
        EXPO_PUBLIC_ALLOW_SANDBOX: "true",
      },
      false,
    );
    expect(cfg).toEqual({
      kind: "http",
      appEnv: "production",
      apiUrl: "https://api.meetserendip.com",
      allowSandbox: false,
    });
    if (cfg.kind !== "http") throw new Error("expected http runtime config");

    const prodApi = createHttpApi(cfg.apiUrl, { production: true, allowSandbox: true });
    expect("completeSandboxPayment" in prodApi).toBe(false);
    expect("completeSandboxVerification" in prodApi).toBe(false);
  });

  it("allows mock fallback only in development when EXPO_PUBLIC_API_URL is unset", () => {
    const cfg = resolveApiRuntimeConfig({ EXPO_PUBLIC_MOCK_STATE: "booked" }, true);
    expect(cfg).toEqual({
      kind: "mock",
      appEnv: "development",
      mockState: "booked",
      mockLatencyMs: 0,
    });
  });

  it("supports explicit TestFlight demo mode before a live API URL exists, and prioritizes https:// EXPO_PUBLIC_API_URL once set", () => {
    expect(() => resolveApiRuntimeConfig({ EXPO_PUBLIC_APP_ENV: "testflight" }, false)).toThrow(
      ApiConfigError,
    );

    const demoCfg = resolveApiRuntimeConfig(
      {
        EXPO_PUBLIC_APP_ENV: "testflight",
        EXPO_PUBLIC_TESTFLIGHT_DEMO: "true",
      },
      false,
    );
    expect(demoCfg).toEqual({
      kind: "mock",
      appEnv: "testflight",
      mockState: "booked",
      mockLatencyMs: 0,
    });

    const liveCfg = resolveApiRuntimeConfig(
      {
        EXPO_PUBLIC_APP_ENV: "testflight",
        EXPO_PUBLIC_TESTFLIGHT_DEMO: "true",
        EXPO_PUBLIC_API_URL: "https://api.meetserendip.com/",
        EXPO_PUBLIC_ALLOW_SANDBOX: "true",
      },
      false,
    );
    expect(liveCfg).toEqual({
      kind: "http",
      appEnv: "testflight",
      apiUrl: "https://api.meetserendip.com",
      allowSandbox: true,
    });

    expect(() =>
      resolveApiRuntimeConfig(
        {
          EXPO_PUBLIC_APP_ENV: "testflight",
          EXPO_PUBLIC_API_URL: "http://127.0.0.1:4000",
        },
        false,
      ),
    ).toThrow(ApiConfigError);
  });

  it("never allows EXPO_PUBLIC_TESTFLIGHT_DEMO to bypass production HTTPS requirements", () => {
    expect(() =>
      resolveApiRuntimeConfig(
        {
          EXPO_PUBLIC_APP_ENV: "production",
          EXPO_PUBLIC_TESTFLIGHT_DEMO: "true",
        },
        false,
      ),
    ).toThrow(ApiConfigError);
  });

  it("blocks createMockApi when EXPO_PUBLIC_APP_ENV is production", () => {
    vi.stubEnv("EXPO_PUBLIC_APP_ENV", "production");
    try {
      expect(() => createMockApi()).toThrow(/disabled in production/);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("createHttpApi resilience & contract parity", () => {
  const INITIAL_SESSION: Session = {
    userId: "u-1",
    tokens: { accessToken: "access-1", refreshToken: "refresh-1" },
  };

  it("reads only the shared phrase, opener and viewer tip from both date endpoints", async () => {
    const meeting = {
      phrase: "蓝色风筝 27",
      tip: "穿双舒服的鞋。",
      opener: "哪本书的封面最吸引你？",
    };
    const payload = { ...meeting, private_notes: "private", tips: { B: "private" } };
    const { impl } = fakeFetch(200, {
      state: "booked",
      upcoming: { id: "date", meeting: payload },
      meeting: payload,
      date_state: "CONFIRMED",
      status: "confirmed",
    });
    const api = createHttpApi("https://api.meetserendip.com", { fetchImpl: impl });
    expect((await api.home(INITIAL_SESSION)).upcoming?.meeting).toEqual(meeting);
    expect((await api.getDateStage?.(INITIAL_SESSION, "date"))?.meeting).toEqual(meeting);
  });

  it("deduplicates concurrent 401 token refreshes into a single-flight rotation", async () => {
    let refreshCalls = 0;
    const authHeadersSeen: string[] = [];
    const sessionUpdates: (Session | null)[] = [];

    const impl: Fetch = (url, init) => {
      if (url.endsWith("/v1/auth/refresh")) {
        refreshCalls += 1;
        const parsed = JSON.parse(init.body ?? "{}") as { refresh_token?: string };
        if (parsed.refresh_token !== "refresh-1" || refreshCalls > 1) {
          return Promise.resolve({
            status: 401,
            json: () => Promise.resolve({ code: "unauthenticated" }),
          });
        }
        return Promise.resolve({
          status: 200,
          json: () =>
            Promise.resolve({
              user_id: "u-1",
              access_token: "access-2",
              refresh_token: "refresh-2",
            }),
        });
      }

      const authHeader = init.headers["authorization"] ?? "";
      authHeadersSeen.push(authHeader);
      if (authHeader !== "Bearer access-2") {
        return Promise.resolve({
          status: 401,
          json: () => Promise.resolve({ code: "unauthenticated" }),
        });
      }

      if (url.endsWith("/payment")) {
        return Promise.resolve({
          status: 200,
          json: () =>
            Promise.resolve({
              date_state: "CHECKIN_PARTIAL",
              paid_booking_enabled: true,
              order: { state: "PAID" },
            }),
        });
      }
      if (url.endsWith("/checkin")) {
        return Promise.resolve({
          status: 200,
          json: () =>
            Promise.resolve({
              my_checked_in: false,
              both_checked_in: false,
              revealed: false,
              checkin_code: "881920",
            }),
        });
      }
      return Promise.resolve({
        status: 200,
        json: () => Promise.resolve({ status: "confirmed", answer_by: null }),
      });
    };

    const api = createHttpApi("https://api.meetserendip.com", {
      fetchImpl: impl,
      production: true,
      retryDelayMs: 0,
      onSessionUpdated: (s) => {
        sessionUpdates.push(s);
      },
    });

    // getDateStage fires 3 concurrent GETs via Promise.all; all 3 hit 401 at once.
    const stage = await api.getDateStage?.(INITIAL_SESSION, "date-1");
    expect(refreshCalls).toBe(1);
    expect(sessionUpdates).toEqual([
      { userId: "u-1", tokens: { accessToken: "access-2", refreshToken: "refresh-2" } },
    ]);
    expect(stage?.dateState).toBe("CHECKIN_PARTIAL");
    expect(stage?.checkinCode).toBe("881920");

    // A follow-up call still passing the pre-rerender INITIAL_SESSION uses the rotated token.
    authHeadersSeen.length = 0;
    await api.getDateStage?.(INITIAL_SESSION, "date-1");
    expect(refreshCalls).toBe(1);
    expect(authHeadersSeen.every((h) => h === "Bearer access-2")).toBe(true);
  });

  it("signs out on 401 refresh rejection, but preserves session on transient 503 refresh failure", async () => {
    const updates: (Session | null)[] = [];
    let refreshStatus = 503;

    const impl: Fetch = (url) => {
      if (url.endsWith("/v1/auth/refresh")) {
        return Promise.resolve({
          status: refreshStatus,
          json: () => Promise.resolve({ code: "unavailable" }),
        });
      }
      return Promise.resolve({
        status: 401,
        json: () => Promise.resolve({ code: "unauthenticated" }),
      });
    };

    const api = createHttpApi("https://api.meetserendip.com", {
      fetchImpl: impl,
      maxGetRetries: 0,
      onSessionUpdated: (s) => {
        updates.push(s);
      },
    });

    await expect(api.home(INITIAL_SESSION)).rejects.toBeInstanceOf(HttpApiError);
    expect(updates).toEqual([]);

    refreshStatus = 401;
    await expect(api.home(INITIAL_SESSION)).rejects.toBeInstanceOf(HttpApiError);
    expect(updates).toEqual([null]);
  });

  it("retries idempotent GET requests on transient 503 / network errors without retrying POST", async () => {
    let getAttempts = 0;
    let postAttempts = 0;

    const impl: Fetch = (_url, init) => {
      if (init.method === "GET") {
        getAttempts += 1;
        if (getAttempts === 1) return Promise.reject(new Error("ECONNRESET"));
        if (getAttempts === 2) {
          return Promise.resolve({ status: 503, json: () => Promise.resolve({}) });
        }
        return Promise.resolve({
          status: 200,
          json: () =>
            Promise.resolve({
              state: "matching",
              upcoming: null,
              relationships: [],
              me: { verification: "verified", matchingPaused: false, profileApproved: true },
            }),
        });
      }
      postAttempts += 1;
      return Promise.resolve({
        status: 503,
        json: () =>
          Promise.resolve({
            code: "unavailable",
            detail: "<!DOCTYPE html><html><body>503 Bad Gateway</body></html>",
            trace_id: "tr-123",
          }),
      });
    };

    const api = createHttpApi("https://api.meetserendip.com", {
      fetchImpl: impl,
      maxGetRetries: 2,
      retryDelayMs: 1,
    });

    const home = await api.home(INITIAL_SESSION);
    expect(home.state).toBe("matching");
    expect(getAttempts).toBe(3);

    await expect(api.createPayment?.(INITIAL_SESSION, "date-1")).rejects.toMatchObject({
      status: 503,
      code: "unavailable",
      message: "HTTP 503",
      traceId: "tr-123",
    });
    expect(postAttempts).toBe(1);
  });

  it("maps backend ContactView statuses (waiting, none, invited, swapped, closed) accurately", async () => {
    const queue: Record<string, unknown>[] = [
      { status: "waiting", mine: { kind: "wechat", value: "my_wx" } },
      { status: "invited" },
      { status: "none" },
      {
        status: "swapped",
        mine: { kind: "wechat", value: "my_wx" },
        theirs: { kind: "phone", value: "13900001111" },
      },
      { status: "closed" },
    ];
    const impl: Fetch = () => {
      const next = queue.shift() ?? { status: "none" };
      return Promise.resolve({ status: 200, json: () => Promise.resolve(next) });
    };

    const api = createHttpApi("https://api.meetserendip.com", { fetchImpl: impl });

    expect(await api.getContact?.(INITIAL_SESSION, "rel-1")).toEqual({
      status: "waiting_other",
      mine: { kind: "wechat", value: "my_wx" },
      theirs: null,
    });
    expect(await api.getContact?.(INITIAL_SESSION, "rel-1")).toEqual({
      status: "open",
      mine: null,
      theirs: null,
    });
    expect(await api.withdrawContact?.(INITIAL_SESSION, "rel-1")).toEqual({
      status: "open",
      mine: null,
      theirs: null,
    });
    expect(
      await api.offerContact?.(INITIAL_SESSION, "rel-1", { kind: "wechat", value: "my_wx" }),
    ).toEqual({
      status: "swapped",
      mine: { kind: "wechat", value: "my_wx" },
      theirs: { kind: "phone", value: "13900001111" },
    });
    expect(await api.getContact?.(INITIAL_SESSION, "rel-1")).toEqual({
      status: "closed",
      mine: null,
      theirs: null,
    });
  });

  it("parses DateStageView refund & ends_at metadata and safety report submission/history", async () => {
    const calls: { method: string; url: string; body?: unknown }[] = [];
    const impl: Fetch = (url, init) => {
      calls.push({
        method: init.method,
        url,
        ...(init.body === undefined ? {} : { body: JSON.parse(init.body) }),
      });
      if (url.endsWith("/v1/dates/d-1")) {
        return Promise.resolve({
          status: 200,
          json: () =>
            Promise.resolve({
              date_id: "d-1",
              status: "closed",
              answer_by: null,
              ends_at: "2026-11-21T09:00:00Z",
            }),
        });
      }
      if (url.endsWith("/v1/dates/d-1/payment")) {
        return Promise.resolve({
          status: 200,
          json: () =>
            Promise.resolve({
              date_state: "CANCELLED_REFUND_PENDING",
              paid_booking_enabled: true,
              order: { state: "PAID" },
              refund: {
                id: "rf-1",
                amount_minor: 8_800,
                state: "SETTLED",
                reason: "force_majeure",
                settled_at: "2026-11-21T09:05:00Z",
              },
            }),
        });
      }
      if (url.endsWith("/v1/dates/d-1/checkin")) {
        return Promise.resolve({
          status: 200,
          json: () =>
            Promise.resolve({
              my_checked_in: false,
              both_checked_in: false,
              revealed: false,
              checkin_code: null,
            }),
        });
      }
      if (url.endsWith("/v1/dates/d-1/report")) {
        return Promise.resolve({
          status: 202,
          json: () => Promise.resolve({ status: "received" }),
        });
      }
      if (url.endsWith("/v1/me/reports")) {
        return Promise.resolve({
          status: 200,
          json: () =>
            Promise.resolve({
              reports: [
                {
                  id: "rep-1",
                  category: "threat_or_violence",
                  created_at: "2026-11-21T09:10:00Z",
                  status: "under_review",
                },
              ],
            }),
        });
      }
      return Promise.resolve({ status: 404, json: () => Promise.resolve({}) });
    };

    const api = createHttpApi("https://api.meetserendip.com", { fetchImpl: impl });
    const stage = await api.getDateStage?.(INITIAL_SESSION, "d-1");
    expect(stage).toEqual({
      dateId: "d-1",
      invitationStatus: "closed",
      answerBy: null,
      endsAt: "2026-11-21T09:00:00Z",
      dateState: "CANCELLED_REFUND_PENDING",
      paidBookingEnabled: true,
      orderState: "PAID",
      refund: {
        amountMinor: 8_800,
        state: "SETTLED",
        reason: "force_majeure",
        settledAt: "2026-11-21T09:05:00Z",
      },
      myCheckedIn: false,
      bothCheckedIn: false,
      revealed: false,
      checkinCode: null,
    });

    await api.reportDate?.(INITIAL_SESSION, "d-1", "threat_or_violence", "  紧急情况说明  ");
    expect(calls.find((c) => c.url.endsWith("/v1/dates/d-1/report"))?.body).toEqual({
      category: "threat_or_violence",
      details: "紧急情况说明",
    });

    const reports = await api.listMyReports?.(INITIAL_SESSION);
    expect(reports).toEqual([
      {
        id: "rep-1",
        category: "threat_or_violence",
        createdAt: "2026-11-21T09:10:00Z",
        status: "under_review",
      },
    ]);
  });

  it("supports +1 NANP auth, Safe-Venue/Safe-Hours home & date stage fields, and BYO-AI portrait import", async () => {
    const calls: { method: string; url: string; body?: unknown }[] = [];
    const impl: Fetch = (url, init) => {
      calls.push({
        method: init.method,
        url,
        ...(init.body === undefined ? {} : { body: JSON.parse(init.body) }),
      });
      if (url.endsWith("/v1/auth/code")) {
        return Promise.resolve({
          status: 202,
          json: () => Promise.resolve({ resend_after_s: 60 }),
        });
      }
      if (url.endsWith("/v1/home")) {
        return Promise.resolve({
          status: 200,
          json: () =>
            Promise.resolve({
              state: "booked",
              upcoming: {
                id: "d-nyc-1",
                startsAt: "2026-11-21T19:00:00Z",
                endsAt: "2026-11-21T20:00:00Z",
                timeZone: "America/New_York",
                venueName: "McNally Jackson Public Bookstore Cafe",
                venueAddress: "52 Prince St, New York, NY",
                venueCategory: "bookstore_cafe",
                venueNeighborhood: "SoHo Transit Hub",
                isPublicSpace: true,
                safetyBadge: "认证公共安全空间",
                safeHoursVerified: true,
                matchReasons: [
                  "Shared love of quiet bookstores",
                  "Aligned long-term goals",
                  "60m micro-date",
                ],
                packageName: "Pour-Over & Pastry",
                amountMinor: 2_800,
                currency: "USD",
                cancelRule: "Full refund 24h prior.",
              },
              pendingFeedback: null,
              relationships: [],
              me: { verification: "verified", matchingPaused: false, profileApproved: true },
            }),
        });
      }
      if (url.endsWith("/v1/interview/import-prompt")) {
        return Promise.resolve({
          status: 200,
          json: () =>
            Promise.resolve({
              version: "byo-ai-v1",
              prompt_zh: "零隐私提示词",
              prompt_en: "Zero-PII prompt",
              expected_keys: ["self.city_region", "self.gender"],
            }),
        });
      }
      if (url.endsWith("/v1/interview/import-external")) {
        return Promise.resolve({
          status: 200,
          json: () =>
            Promise.resolve({
              source: "claude",
              draft: {
                id: "v-draft-1",
                version: 1,
                state: "draft",
                approved_at: null,
                facts: [
                  {
                    key: "self.city_region",
                    value: "US_NYC",
                    provenance: "explicit",
                    certainty: "high",
                    visibility: "matching",
                    required: true,
                    hard: true,
                  },
                ],
              },
              imported_keys: ["self.city_region"],
              ignored_count: 2,
              needs_consent_for: [],
              ready_to_approve: false,
              missing_required: ["self.relationship_goal"],
            }),
        });
      }
      return Promise.resolve({ status: 404, json: () => Promise.resolve({}) });
    };

    const api = createHttpApi("https://api.meetserendip.com", { fetchImpl: impl });
    expect(await api.requestCode("+14155552671")).toEqual({ ok: true });
    expect(calls[0]?.body).toEqual({ phone: "+14155552671" });

    const home = await api.home(INITIAL_SESSION);
    expect(home.upcoming).toMatchObject({
      id: "d-nyc-1",
      endsAt: "2026-11-21T20:00:00Z",
      venueCategory: "bookstore_cafe",
      venueNeighborhood: "SoHo Transit Hub",
      isPublicSpace: true,
      safetyBadge: "认证公共安全空间",
      safeHoursVerified: true,
      currency: "USD",
      amountMinor: 2_800,
      matchReasons: [
        "Shared love of quiet bookstores",
        "Aligned long-term goals",
        "60m micro-date",
      ],
    });

    const prompt = await api.getExternalImportPrompt?.(INITIAL_SESSION);
    expect(prompt).toEqual({
      version: "byo-ai-v1",
      promptZh: "零隐私提示词",
      promptEn: "Zero-PII prompt",
      expectedKeys: ["self.city_region", "self.gender"],
    });

    const imported = await api.importExternalPortrait?.(
      INITIAL_SESSION,
      '{"self.city_region":"US_NYC","real_name":"Alice"}',
      "claude",
    );
    expect(imported).toMatchObject({
      source: "claude",
      importedKeys: ["self.city_region"],
      ignoredCount: 2,
      readyToApprove: false,
      missingRequired: ["self.relationship_goal"],
    });
  });

  it("parses Round 4 Soul Mirror, Chemistry Archetype, Icebreaker, Subtext Insights, and sends 5s Micro-Reflection feedback", async () => {
    const calls: { method: string; url: string; body?: unknown }[] = [];
    const impl: Fetch = (url, init) => {
      calls.push({
        method: init.method,
        url,
        ...(init.body === undefined ? {} : { body: JSON.parse(init.body) }),
      });
      if (url.endsWith("/v1/home")) {
        return Promise.resolve({
          status: 200,
          json: () =>
            Promise.resolve({
              state: "booked",
              soulMirrorInsight: "AI 长期记忆发现你在松弛留白的对话中更容易充电。",
              upcoming: {
                id: "d-r4-1",
                startsAt: "2026-11-21T07:00:00Z",
                endsAt: "2026-11-21T08:00:00Z",
                timeZone: "Asia/Shanghai",
                venueName: "方所公共书店咖啡馆",
                venueAddress: "天河路 383 号",
                venueCategory: "bookstore_cafe",
                isPublicSpace: true,
                safeHoursVerified: true,
                matchReasons: ["节奏契合", "公共书店", "松弛互补"],
                chemistryArchetype: "unexpected_soulmate",
                icebreakerQuestion: "周末没有消息打扰时，最理想的 3 小时怎么过？",
                packageName: "双人下午茶",
                amountMinor: 8_800,
                currency: "CNY",
                cancelRule: "24h 免费取消",
              },
              pendingFeedback: null,
              relationships: [],
              me: { verification: "verified", matchingPaused: false, profileApproved: true },
            }),
        });
      }
      if (url.endsWith("/v1/dates/d-r4-1")) {
        return Promise.resolve({
          status: 200,
          json: () =>
            Promise.resolve({
              status: "confirmed",
              answer_by: null,
              ends_at: "2026-11-21T08:00:00Z",
              safe_hours_verified: true,
              match_reasons: ["节奏契合", "公共书店", "松弛互补"],
              chemistry_archetype: "complementary_spark",
              icebreaker_question: "最近一次让你忘记看手机的时刻是什么？",
              venue: {
                category: "bookstore_cafe",
                neighborhood: "天河核心商圈",
                safety_badge: "认证公共安全空间",
                is_public_space: true,
              },
            }),
        });
      }
      if (url.endsWith("/v1/dates/d-r4-1/payment")) {
        return Promise.resolve({
          status: 200,
          json: () =>
            Promise.resolve({
              date_state: "CONFIRMED",
              paid_booking_enabled: true,
              order: { state: "PAID" },
            }),
        });
      }
      if (url.endsWith("/v1/dates/d-r4-1/checkin")) {
        return Promise.resolve({
          status: 200,
          json: () =>
            Promise.resolve({
              my_checked_in: false,
              both_checked_in: false,
              revealed: false,
              checkin_code: "889900",
            }),
        });
      }
      if (url.endsWith("/v1/interview/turn")) {
        return Promise.resolve({
          status: 200,
          json: () =>
            Promise.resolve({
              session_id: "s-1",
              assistant_text: "记下了你的松弛感需求。",
              applied_keys: ["self.attachment_style"],
              needs_consent_for: [],
              suggestions: [],
              next_missing_key: null,
              complete: true,
              missing_required: [],
              subtext_insights: [
                {
                  axis: "emotional_safety",
                  observation: "偏爱不紧绷的留白确认感",
                  signal_weight: 0.75,
                  confidence: 0.88,
                },
              ],
            }),
        });
      }
      if (url.endsWith("/v1/dates/d-r4-1/feedback")) {
        return Promise.resolve({
          status: 200,
          json: () => Promise.resolve({ status: "mutual" }),
        });
      }
      return Promise.resolve({ status: 404, json: () => Promise.resolve({}) });
    };

    const api = createHttpApi("https://api.meetserendip.com", { fetchImpl: impl });
    const home = await api.home(INITIAL_SESSION);
    expect(home.soulMirrorInsight).toBe("AI 长期记忆发现你在松弛留白的对话中更容易充电。");
    expect(home.upcoming?.chemistryArchetype).toBe("unexpected_soulmate");
    expect(home.upcoming?.icebreakerQuestion).toBe("周末没有消息打扰时，最理想的 3 小时怎么过？");

    const stage = await api.getDateStage?.(INITIAL_SESSION, "d-r4-1");
    expect(stage?.chemistryArchetype).toBe("complementary_spark");
    expect(stage?.icebreakerQuestion).toBe("最近一次让你忘记看手机的时刻是什么？");

    const turn = await api.sendInterviewTurn?.(INITIAL_SESSION, "我比较慢热，需要留白", "text");
    expect(turn?.subtextInsights).toEqual([
      {
        axis: "emotional_safety",
        observation: "偏爱不紧绷的留白确认感",
        signalWeight: 0.75,
        confidence: 0.88,
      },
    ]);

    const fb = await api.submitFeedback?.(INITIAL_SESSION, "d-r4-1", {
      feltSafe: true,
      comfort: 5,
      wantsToContinue: true,
      decision: "yes",
      energyAfter: "energized",
      feltUnexpectedSpark: true,
    });
    expect(fb).toEqual({ status: "mutual" });
    expect(calls.at(-1)?.body).toEqual({
      felt_safe: true,
      comfort: 5,
      wants_to_continue: true,
      decision: "yes",
      energy_after: "energized",
      felt_unexpected_spark: true,
    });
  });

  it("wires Round 5 /v1/agent/{pair/start,pair/:code,claim} direct AI-agent onboarding contract", async () => {
    let pairPolls = 0;
    const impl: Fetch = (url, init) => {
      if (url.endsWith("/v1/agent/pair/start") && init.method === "POST") {
        return Promise.resolve({
          status: 200,
          json: () =>
            Promise.resolve({
              pair_code: "K9M4X2",
              expires_at: "2026-12-23T00:00:00Z",
              skill_url: "https://api.meetserendip.com/v1/agent/skill.md?pair_code=K9M4X2",
              command:
                "Read https://api.meetserendip.com/v1/agent/skill.md?pair_code=K9M4X2 and onboard me to Serendip",
            }),
        });
      }
      if (url.endsWith("/v1/agent/pair/K9M4X2") && init.method === "GET") {
        pairPolls += 1;
        if (pairPolls === 1) {
          return Promise.resolve({
            status: 200,
            json: () =>
              Promise.resolve({
                status: "pending",
                pair_code: "K9M4X2",
                expires_at: "2026-12-23T00:00:00Z",
                profile_ready: false,
              }),
          });
        }
        return Promise.resolve({
          status: 200,
          json: () =>
            Promise.resolve({
              status: "completed",
              pair_code: "K9M4X2",
              profile_ready: true,
              agent_name: "claude",
              session: {
                user_id: "u-agent-1",
                new_account: true,
                access_token: "sa_agent_tok",
                access_expires_at: "2026-12-23T01:00:00Z",
                refresh_token: "sr_agent_tok",
                refresh_expires_at: "2027-01-22T00:00:00Z",
              },
            }),
        });
      }
      if (url.endsWith("/v1/agent/pair/EXPIRE") && init.method === "GET") {
        return Promise.resolve({ status: 410, json: () => Promise.resolve({}) });
      }
      if (url.endsWith("/v1/agent/claim") && init.method === "POST") {
        const body =
          init.body !== undefined ? (JSON.parse(init.body) as { claim_code?: string }) : {};
        if (body.claim_code === "K9M4X2") {
          return Promise.resolve({
            status: 200,
            json: () =>
              Promise.resolve({
                user_id: "u-claimed-1",
                new_account: true,
                access_token: "sa_claim_1",
                refresh_token: "sr_claim_1",
              }),
          });
        }
        return Promise.resolve({
          status: 400,
          json: () => Promise.resolve({ code: "invalid_code" }),
        });
      }
      return Promise.resolve({ status: 404, json: () => Promise.resolve({}) });
    };

    const api = createHttpApi("https://api.meetserendip.com", { fetchImpl: impl });
    const started = await api.startAgentPair?.();
    expect(started).toEqual({
      pairCode: "K9M4X2",
      expiresAt: "2026-12-23T00:00:00Z",
      command:
        "Read https://api.meetserendip.com/v1/agent/skill.md?pair_code=K9M4X2 and onboard me to Serendip",
    });

    expect(await api.pollAgentPair?.("k9m-4x2")).toEqual({
      status: "pending",
      profileReady: false,
    });
    expect(await api.pollAgentPair?.("K9M4X2")).toEqual({
      status: "completed",
      profileReady: true,
      agentName: "claude",
      session: {
        userId: "u-agent-1",
        tokens: { accessToken: "sa_agent_tok", refreshToken: "sr_agent_tok" },
      },
    });
    expect(await api.pollAgentPair?.("EXPIRE")).toEqual({
      status: "expired",
      profileReady: false,
    });

    expect(await api.claimAgentCode?.("k9m-4x2")).toEqual({
      ok: true,
      session: {
        userId: "u-claimed-1",
        tokens: { accessToken: "sa_claim_1", refreshToken: "sr_claim_1" },
      },
    });
    expect(await api.claimAgentCode?.("WRONG1")).toEqual({
      ok: false,
      problem: "invalid_code",
    });
  });

  it("parses Round 7 personalAura, counterpartAura / counterpart_aura, and personal_aura while sanitizing hostile values", async () => {
    let homeCall = 0;
    const impl: Fetch = (url) => {
      if (url.endsWith("/v1/home")) {
        homeCall += 1;
        if (homeCall === 1) {
          return Promise.resolve({
            status: 200,
            json: () =>
              Promise.resolve({
                state: "booked",
                personalAura: "alpine_sage",
                upcoming: {
                  id: "d-aura-1",
                  startsAt: "2026-11-21T23:00:00Z",
                  timeZone: "America/Los_Angeles",
                  venueName: "Kepler's Books & Literary Café",
                  venueAddress: "Menlo Park · 1010 El Camino Real",
                  counterpartAura: "terracotta_clay",
                  meeting: {
                    role: "ask",
                    call: "Excuse me—is this table forty-two?",
                    reply: "Always. Don't panic.",
                    nod: "Hitchhiker's Guide",
                    tip: "Linger near the front shelves and ask with an easy smile.",
                    opener: "A book you picked up for its cover?",
                  },
                  packageName: "Pour-Over & Pastry",
                  amountMinor: 1_800,
                  currency: "USD",
                  cancelRule: "Full refund 24h prior.",
                },
                pendingFeedback: null,
                relationships: [],
                me: { verification: "verified", matchingPaused: false, profileApproved: true },
              }),
          });
        }
        return Promise.resolve({
          status: 200,
          json: () =>
            Promise.resolve({
              state: "new",
              personalAura: "neon_lime_#00ff00",
              schedulingMissing: ["self.city_region", "self.availability"],
              upcoming: null,
              pendingFeedback: null,
              relationships: [],
              me: { verification: "not_started", matchingPaused: false, profileApproved: false },
            }),
        });
      }
      if (url.endsWith("/v1/dates/d-aura-1")) {
        return Promise.resolve({
          status: 200,
          json: () =>
            Promise.resolve({
              status: "confirmed",
              answer_by: null,
              counterpart_aura: "terracotta_clay",
              meeting: {
                role: "reply",
                call: "Excuse me—is this table forty-two?",
                reply: "Always. Don't panic.",
                nod: "Hitchhiker's Guide",
                phrase: "Excuse me—is this table forty-two? — Always. Don't panic.",
                tip: "Claim a quiet table near the shelves.",
                opener: "A book you picked up for its cover?",
              },
            }),
        });
      }
      if (url.endsWith("/v1/dates/d-aura-1/payment")) {
        return Promise.resolve({
          status: 200,
          json: () =>
            Promise.resolve({
              date_state: "CONFIRMED",
              paid_booking_enabled: true,
              order: { state: "PAID" },
            }),
        });
      }
      if (url.endsWith("/v1/dates/d-aura-1/checkin")) {
        return Promise.resolve({
          status: 200,
          json: () =>
            Promise.resolve({
              my_checked_in: false,
              both_checked_in: false,
              revealed: false,
              checkin_code: "520131",
            }),
        });
      }
      if (url.endsWith("/v1/agent/pair/AURA77")) {
        return Promise.resolve({
          status: 200,
          json: () =>
            Promise.resolve({
              status: "completed",
              profile_ready: true,
              agent_name: "claude",
              personal_aura: "dusk_iris",
              session: {
                user_id: "u-aura-77",
                access_token: "sa_aura",
                refresh_token: "sr_aura",
              },
            }),
        });
      }
      if (url.endsWith("/v1/interview/import-external")) {
        return Promise.resolve({
          status: 200,
          json: () =>
            Promise.resolve({
              source: "claude",
              draft: null,
              imported_keys: ["self.city_region"],
              ignored_count: 0,
              needs_consent_for: [],
              ready_to_approve: true,
              missing_required: [],
              personal_aura: "fjord_teal",
            }),
        });
      }
      return Promise.resolve({ status: 404, json: () => Promise.resolve({}) });
    };

    const api = createHttpApi("https://api.meetserendip.com", { fetchImpl: impl });
    const bookedHome = await api.home(INITIAL_SESSION);
    expect(bookedHome.personalAura).toBe("alpine_sage");
    expect(bookedHome.upcoming?.pairedAura).toBe("terracotta_clay");
    expect(bookedHome.upcoming?.meeting).toEqual({
      role: "ask",
      call: "Excuse me—is this table forty-two?",
      reply: "Always. Don't panic.",
      nod: "Hitchhiker's Guide",
      phrase: "Excuse me—is this table forty-two? — Always. Don't panic.",
      tip: "Linger near the front shelves and ask with an easy smile.",
      opener: "A book you picked up for its cover?",
    });

    const stage = await api.getDateStage?.(INITIAL_SESSION, "d-aura-1");
    expect(stage?.pairedAura).toBe("terracotta_clay");
    expect(stage?.meeting).toMatchObject({
      role: "reply",
      call: "Excuse me—is this table forty-two?",
      reply: "Always. Don't panic.",
      nod: "Hitchhiker's Guide",
    });

    const hostileHome = await api.home(INITIAL_SESSION);
    expect(hostileHome.personalAura).toBe("gallery_ivory");
    expect(hostileHome.schedulingMissing).toEqual(["self.city_region", "self.availability"]);

    const polled = await api.pollAgentPair?.("AURA77");
    expect(polled).toMatchObject({
      status: "completed",
      personalAura: "dusk_iris",
    });

    const imported = await api.importExternalPortrait?.(
      INITIAL_SESSION,
      '{"self.city_region":"US_NYC"}',
      "claude",
    );
    expect(imported?.personalAura).toBe("fjord_teal");
  });
});
