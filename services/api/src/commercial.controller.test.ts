import { createLocalInterviewProvider } from "@serendipity/ai-adapters";
import type {
  CheckinRepository,
  ConsentAdminRepository,
  ConsentScopeStatus,
  HomeRepository,
  InterviewRepository,
  PaymentRepository,
  ProfileRepository,
  ProfileVersion,
} from "@serendipity/db";
import { ProfileNotApprovable } from "@serendipity/db/profile";
import { createFakeIdentityProvider, createIdentityService } from "@serendipity/identity";
import { createSandboxPaymentProvider } from "@serendipity/payments";
import { createPrivacyService } from "@serendipity/privacy";
import { NO_FACTS } from "@serendipity/profile";
import type { Facts } from "@serendipity/profile";
import { afterEach, describe, expect, it } from "vitest";

import { createApi } from "./app.js";
import type { CommercialDeps } from "./app.module.js";
import { DEV_CALLER_HEADER, devHeaderCallers } from "./callers.js";
import { READY, captureLogs, fixedReadiness } from "./test-support.js";

const NOW = new Date("2026-11-21T10:00:00Z");
const ME = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const DATE_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const as = { [DEV_CALLER_HEADER]: ME };

let running: Awaited<ReturnType<typeof createApi>> | undefined;

afterEach(async () => {
  await running?.app.close();
  running = undefined;
});

function buildCommercialDeps(env: "test" | "prod" = "test"): CommercialDeps {
  const secret = "test-secret-key-at-least-32-bytes-long-000";
  const consentsState = new Map<string, boolean>([
    ["voice_processing", true],
    ["profile_matching", true],
  ]);
  const consents: ConsentAdminRepository = {
    listForUser: () =>
      Promise.resolve<ConsentScopeStatus[]>([
        {
          scope: "voice_processing",
          version: 1,
          minimumVersion: 1,
          description: "Voice & transcript",
          granted: consentsState.get("voice_processing") === true,
          grantedAt: NOW,
        },
        {
          scope: "dietary_restrictions",
          version: 1,
          minimumVersion: 1,
          description: "Dietary",
          granted: consentsState.get("dietary_restrictions") === true,
          grantedAt: null,
        },
      ]),
    grant: (_u, scope) => {
      consentsState.set(scope, true);
      return Promise.resolve({
        scope,
        version: 1,
        minimumVersion: 1,
        description: scope,
        granted: true,
        grantedAt: NOW,
      });
    },
    revoke: (_u, scope) => {
      consentsState.set(scope, false);
      return Promise.resolve({
        scope,
        version: 1,
        minimumVersion: 1,
        description: scope,
        granted: false,
        grantedAt: null,
      });
    },
  };

  let draftFacts: Facts = NO_FACTS;
  let approvedVersion: ProfileVersion | undefined;

  const profileRepo: ProfileRepository = {
    approved: () => Promise.resolve(approvedVersion),
    draft: () =>
      Promise.resolve({
        id: "draft-1",
        userId: ME,
        version: 1,
        state: "draft",
        approvedAt: null,
        facts: draftFacts,
      }),
    openDraft: () =>
      Promise.resolve({
        id: "draft-1",
        userId: ME,
        version: 1,
        state: "draft",
        approvedAt: null,
        facts: draftFacts,
      }),
    saveDraft: (_id, facts) => {
      draftFacts = facts;
      return Promise.resolve();
    },
    approve: () => {
      if (!draftFacts.has("self.city_region")) {
        return Promise.reject(new ProfileNotApprovable(["self.city_region"]));
      }
      approvedVersion = {
        id: "draft-1",
        userId: ME,
        version: 1,
        state: "approved",
        approvedAt: NOW,
        facts: draftFacts,
      };
      return Promise.resolve(approvedVersion);
    },
    withdraw: () => Promise.resolve(true),
  };

  const turns: {
    id: string;
    role: "user" | "assistant";
    content: string;
    proposals: unknown[];
    createdAt: Date;
  }[] = [];
  const interviews: InterviewRepository = {
    latestOrCreate: (_u, mode) =>
      Promise.resolve({
        id: "sess-1",
        userId: ME,
        mode,
        status: "active",
        createdAt: NOW,
        updatedAt: NOW,
      }),
    turns: () => Promise.resolve([...turns]),
    appendTurn: (_s, role, content, proposals = []) => {
      const item = {
        id: `turn-${String(turns.length + 1)}`,
        role,
        content,
        proposals: [...proposals],
        createdAt: NOW,
      };
      turns.push(item);
      return Promise.resolve(item);
    },
    completeSession: () => Promise.resolve(),
  };

  const fakeId = createFakeIdentityProvider({ env: "test", secret });
  const attestations: {
    provider: string;
    providerRef: string;
    ageVerified: boolean;
    realPersonVerified: boolean;
    verifiedAt: Date;
    expiresAt: Date | null;
  }[] = [];

  const identityService = createIdentityService({
    provider: fakeId,
    store: {
      attestationsFor: () => Promise.resolve(attestations),
      record: (_u, att) => {
        attestations.push(att);
        return Promise.resolve("recorded");
      },
    },
    now: () => NOW,
  });

  const privacyService = createPrivacyService({
    repository: {
      exportForUser: () =>
        Promise.resolve({
          schemaVersion: 1,
          account: { id: ME, status: "active", createdAt: NOW },
          identity: [],
          consent: [],
          profiles: [],
          profileFacts: [],
          matchPolicies: [],
          photos: [],
          visualFeatures: [],
          invitations: [],
          feedback: [],
          deckSettings: [],
          contactOffers: [],
          reportsFiled: [],
          sentMessages: [],
          auditHistory: [],
          transactionRecords: { dates: [], checkins: [], paymentOrders: [], refunds: [] },
        }),
      requestDeletion: () =>
        Promise.resolve({
          id: "del-1",
          status: "requested",
          requestedAt: NOW,
          completedAt: null,
          attempts: 0,
          failureStage: null,
          retainedSummary: {},
        }),
      deletionStatus: () => Promise.resolve(null),
      claimDeletion: () => Promise.resolve(false),
      pendingDeletionUserIds: () => Promise.resolve([]),
      photoIdsForDeletion: () => Promise.resolve([]),
      finalizeDeletion: () => Promise.reject(new Error("unused")),
      failDeletion: () => Promise.resolve(),
    },
    media: { remove: () => Promise.resolve() },
  });

  const sandboxPay = createSandboxPaymentProvider({ env: "test", secret });
  let orderId: string | null = null;
  let paid = false;
  const paymentsRepo: PaymentRepository = {
    forUserDate: (_u, dId) =>
      Promise.resolve(
        dId === DATE_ID
          ? {
              dateId: DATE_ID,
              dateState: paid ? "CONFIRMED" : "PAYMENT_PENDING",
              startsAt: new Date("2026-11-25T10:00:00Z"),
              amountMinor: 8800,
              currency: "CNY",
              cancelRule: "24h full",
              order: orderId
                ? {
                    id: "ord-1",
                    dateId: DATE_ID,
                    amountMinor: 8800,
                    currency: "CNY",
                    state: paid ? "PAID" : "REQUIRES_ACTION",
                    provider: sandboxPay.name,
                    providerOrderId: orderId,
                    paidAt: paid ? NOW : null,
                    createdAt: NOW,
                  }
                : null,
              refund: null,
            }
          : null,
      ),
    createOrder: async (_u, _d, provider) => {
      const created = await provider.createOrder({
        dateId: DATE_ID,
        userId: ME,
        amountMinor: 8800,
        currency: "CNY",
        idempotencyKey: "k1",
        description: "Tea",
      });
      orderId = created.providerOrderId;
      return {
        kind: "created",
        order: {
          id: "ord-1",
          dateId: DATE_ID,
          amountMinor: 8800,
          currency: "CNY",
          state: "REQUIRES_ACTION",
          provider: provider.name,
          providerOrderId: orderId,
          paidAt: null,
          createdAt: NOW,
        },
        checkoutUrl: created.checkoutUrl,
      };
    },
    confirmFreeBooking: () => Promise.resolve({ kind: "confirmed", dateState: "CONFIRMED" }),
    recordWebhookAndSettle: () => {
      paid = true;
      return Promise.resolve({ kind: "processed", dateState: "CONFIRMED", orderState: "PAID" });
    },
    cancelAndRefund: () =>
      Promise.resolve({
        kind: "cancelled",
        dateState: "CLOSED",
        refundMinor: 8800,
        percentage: 100,
        tier: "full_24h",
      }),
    expireDueOrders: () => Promise.resolve(0),
  };

  let checkedIn = false;
  const checkinsRepo: CheckinRepository = {
    passForUserDate: (_u, dId) =>
      Promise.resolve(
        dId === DATE_ID
          ? {
              dateId: DATE_ID,
              dateState: checkedIn ? "REVEALED" : "CONFIRMED",
              myCheckedIn: checkedIn,
              bothCheckedIn: checkedIn,
              revealed: checkedIn,
              checkinCode: "123456",
              startsAt: NOW,
              venueName: "示例咖啡馆",
              venueAddress: "示例路 1 号",
            }
          : null,
      ),
    checkIn: () => {
      checkedIn = true;
      return Promise.resolve({
        kind: "checked_in",
        pass: {
          dateId: DATE_ID,
          dateState: "REVEALED",
          myCheckedIn: true,
          bothCheckedIn: true,
          revealed: true,
          checkinCode: "123456",
          startsAt: NOW,
          venueName: "示例咖啡馆",
          venueAddress: "示例路 1 号",
        },
      });
    },
    advanceEndedDates: () => Promise.resolve(0),
  };

  const homeRepo: HomeRepository = {
    forUser: () =>
      Promise.resolve({
        state: "new",
        upcoming: null,
        pendingFeedback: null,
        relationships: [],
        me: { verification: "not_started", matchingPaused: false, profileApproved: false },
      }),
    registerPushToken: () => Promise.resolve(),
  };

  return {
    env,
    callers: devHeaderCallers(env),
    clock: () => NOW,
    home: homeRepo,
    profile: {
      repository: profileRepo,
      interviews,
      ai: createLocalInterviewProvider(),
      consents,
    },
    identity: {
      service: identityService,
      sandbox: env === "prod" ? null : fakeId,
    },
    privacy: {
      service: privacyService,
      consents,
    },
    payments: {
      repository: paymentsRepo,
      provider: sandboxPay,
      sandbox: env === "prod" ? null : sandboxPay,
      paidBookingEnabled: true,
    },
    checkins: {
      repository: checkinsRepo,
      secret,
    },
  };
}

describe("commercial API controllers", () => {
  it("serves home, push-token, interview, profile patching, and approval", async () => {
    const logs = captureLogs();
    running = await createApi({
      env: "test",
      logger: logs.logger,
      readiness: fixedReadiness(READY),
      commercial: buildCommercialDeps("test"),
    });

    const home = await running.app.inject({ method: "GET", url: "/v1/home", headers: as });
    expect(home.statusCode).toBe(200);
    expect(home.json()).toMatchObject({
      state: "new",
      schedulingMissing: [
        "self.city_region",
        "self.availability",
        "self.birth_year",
        "self.gender",
        "seeking.genders",
      ],
    });

    const push = await running.app.inject({
      method: "POST",
      url: "/v1/me/push-token",
      headers: as,
      payload: { platform: "web", token: "push-abc" },
    });
    expect(push.statusCode).toBe(204);

    const started = await running.app.inject({
      method: "POST",
      url: "/v1/interview/start",
      headers: as,
      payload: { mode: "text" },
    });
    expect(started.statusCode).toBe(200);
    expect(started.json<{ turns: unknown[] }>().turns).toHaveLength(1);

    const turn = await running.app.inject({
      method: "POST",
      url: "/v1/interview/turn",
      headers: as,
      payload: { message: "我在广州天河" },
    });
    expect(turn.statusCode).toBe(200);
    expect(turn.json<{ applied_keys: string[] }>().applied_keys).toContain("self.city_region");

    const confirm = await running.app.inject({
      method: "PATCH",
      url: "/v1/profile/draft/facts",
      headers: as,
      payload: { facts: [{ key: "self.city_region", confirm: true }] },
    });
    expect(confirm.statusCode).toBe(200);

    const approved = await running.app.inject({
      method: "POST",
      url: "/v1/profile/draft/approve",
      headers: as,
    });
    expect(approved.statusCode).toBe(200);
    expect(approved.json<{ approved: { state: string } }>().approved.state).toBe("approved");

    const homeAfterApprove = await running.app.inject({
      method: "GET",
      url: "/v1/home",
      headers: as,
    });
    expect(homeAfterApprove.statusCode).toBe(200);
    expect(homeAfterApprove.json()).toMatchObject({
      schedulingMissing: ["self.availability", "self.birth_year", "self.gender", "seeking.genders"],
    });
  });

  it("handles identity verification, privacy consents/export/delete, payments and check-in", async () => {
    const logs = captureLogs();
    running = await createApi({
      env: "test",
      logger: logs.logger,
      readiness: fixedReadiness(READY),
      commercial: buildCommercialDeps("test"),
    });

    const idStart = await running.app.inject({
      method: "POST",
      url: "/v1/identity/start",
      headers: as,
    });
    expect(idStart.statusCode).toBe(200);
    const { provider_ref } = idStart.json<{ provider_ref: string }>();

    const idComplete = await running.app.inject({
      method: "POST",
      url: "/v1/identity/sandbox/complete",
      headers: as,
      payload: { provider_ref },
    });
    expect(idComplete.statusCode).toBe(200);

    const idStatus = await running.app.inject({
      method: "GET",
      url: "/v1/identity/status",
      headers: as,
    });
    expect(idStatus.json()).toMatchObject({ eligible: true, status: "verified" });

    const grant = await running.app.inject({
      method: "PUT",
      url: "/v1/privacy/consents/dietary_restrictions",
      headers: as,
    });
    expect(grant.statusCode).toBe(200);
    expect(grant.json()).toMatchObject({ granted: true });

    const exported = await running.app.inject({
      method: "POST",
      url: "/v1/privacy/export",
      headers: as,
    });
    expect(exported.statusCode).toBe(200);

    const delReq = await running.app.inject({
      method: "POST",
      url: "/v1/privacy/delete",
      headers: as,
    });
    expect(delReq.statusCode).toBe(202);

    const payCreate = await running.app.inject({
      method: "POST",
      url: `/v1/dates/${DATE_ID}/payment`,
      headers: as,
    });
    expect(payCreate.statusCode).toBe(200);

    const sandboxPay = await running.app.inject({
      method: "POST",
      url: `/v1/dates/${DATE_ID}/payment/sandbox/pay`,
      headers: as,
    });
    expect(sandboxPay.statusCode).toBe(200);
    expect(sandboxPay.json()).toMatchObject({ date_state: "CONFIRMED" });

    const checkin = await running.app.inject({
      method: "POST",
      url: `/v1/dates/${DATE_ID}/checkin`,
      headers: as,
      payload: { code: "123456", method: "qr" },
    });
    expect(checkin.statusCode).toBe(200);
    expect(checkin.json()).toMatchObject({ revealed: true });

    const cancel = await running.app.inject({
      method: "POST",
      url: `/v1/dates/${DATE_ID}/cancel`,
      headers: as,
    });
    expect(cancel.statusCode).toBe(200);
    expect(cancel.json()).toMatchObject({ percentage: 100 });
  });

  it("refuses sandbox endpoints with 404 in prod", async () => {
    const logs = captureLogs();
    running = await createApi({
      env: "prod",
      logger: logs.logger,
      readiness: fixedReadiness(READY),
      commercial: buildCommercialDeps("prod"),
    });

    const idSandbox = await running.app.inject({
      method: "POST",
      url: "/v1/identity/sandbox/complete",
      payload: { provider_ref: "abc" },
    });
    expect(idSandbox.statusCode).toBe(404);

    const paySandbox = await running.app.inject({
      method: "POST",
      url: `/v1/dates/${DATE_ID}/payment/sandbox/pay`,
    });
    expect(paySandbox.statusCode).toBe(404);
  });

  it("blocks check-in code bypass, cross-user sandbox KYC IDOR, and unconsented voice sessions", async () => {
    const logs = captureLogs();
    const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    running = await createApi({
      env: "test",
      logger: logs.logger,
      readiness: fixedReadiness(READY),
      commercial: buildCommercialDeps("test"),
    });

    // Omitted, empty, wrong, or invalid-method check-in attempts are all rejected.
    const emptyCheckin = await running.app.inject({
      method: "POST",
      url: `/v1/dates/${DATE_ID}/checkin`,
      headers: as,
      payload: {},
    });
    expect(emptyCheckin.statusCode).toBe(400);
    expect(emptyCheckin.json()).toMatchObject({ code: "invalid_request" });

    const blankCheckin = await running.app.inject({
      method: "POST",
      url: `/v1/dates/${DATE_ID}/checkin`,
      headers: as,
      payload: { code: "   " },
    });
    expect(blankCheckin.statusCode).toBe(400);

    const wrongCodeCheckin = await running.app.inject({
      method: "POST",
      url: `/v1/dates/${DATE_ID}/checkin`,
      headers: as,
      payload: { code: "999999" },
    });
    expect(wrongCodeCheckin.statusCode).toBe(400);
    expect(wrongCodeCheckin.json()).toMatchObject({ code: "invalid_code" });

    const badMethodCheckin = await running.app.inject({
      method: "POST",
      url: `/v1/dates/${DATE_ID}/checkin`,
      headers: as,
      payload: { code: "123456", method: "forged" },
    });
    expect(badMethodCheckin.statusCode).toBe(400);

    // Cross-user IDOR on sandbox KYC completion is rejected with 404.
    const idStart = await running.app.inject({
      method: "POST",
      url: "/v1/identity/start",
      headers: as,
    });
    const { provider_ref } = idStart.json<{ provider_ref: string }>();
    const hijacked = await running.app.inject({
      method: "POST",
      url: "/v1/identity/sandbox/complete",
      headers: { [DEV_CALLER_HEADER]: OTHER },
      payload: { provider_ref },
    });
    expect(hijacked.statusCode).toBe(404);

    const unknownRef = await running.app.inject({
      method: "POST",
      url: "/v1/identity/sandbox/complete",
      headers: as,
      payload: { provider_ref: "fake_unknown_session_ref" },
    });
    expect(unknownRef.statusCode).toBe(404);

    // Revoking voice_processing disables cloud voice session token issuance.
    await running.app.inject({
      method: "DELETE",
      url: "/v1/privacy/consents/voice_processing",
      headers: as,
    });
    const voiceOffer = await running.app.inject({
      method: "POST",
      url: "/v1/interview/voice-session",
      headers: as,
    });
    expect(voiceOffer.statusCode).toBe(200);
    expect(voiceOffer.json()).toMatchObject({ supported: false, session_token: null });
  });

  it("serves BYO-AI import prompt and stages sanitized ChatGPT/Claude portraits into draft only", async () => {
    const logs = captureLogs();
    running = await createApi({
      env: "test",
      logger: logs.logger,
      readiness: fixedReadiness(READY),
      commercial: buildCommercialDeps("test"),
    });

    const promptRes = await running.app.inject({
      method: "GET",
      url: "/v1/interview/import-prompt",
      headers: as,
    });
    expect(promptRes.statusCode).toBe(200);
    expect(promptRes.headers["cache-control"]).toBe("no-store");
    const promptBody = promptRes.json<{ version: string; expected_keys: string[] }>();
    expect(promptBody.version).toBe("byo-ai-v2");
    expect(promptBody.expected_keys).toEqual(
      expect.arrayContaining([
        "self.city_region",
        "self.gender",
        "self.attachment_style",
        "self.conflict_repair",
        "date.budget_per_person",
      ]),
    );

    const importRes = await running.app.inject({
      method: "POST",
      url: "/v1/interview/import-external",
      headers: as,
      payload: {
        source: "chatgpt",
        raw_text: [
          "```json",
          JSON.stringify({
            real_name: "Alice",
            "self.city_region": "US_NYC",
            "self.gender": "woman",
            "seeking.genders": ["man"],
            "self.birth_year": 1998,
            "self.relationship_goal": "long_term",
            "seeking.relationship_goals": ["long_term", "open_to_long_term"],
            "self.availability": [{ day: "sat", from: "14:00", to: "18:00" }],
            "seeking.age_range": { min: 26, max: 34 },
            "date.budget_per_person": { currency: "USD", max_minor: 4500 },
            "date.dietary_restrictions": ["vegan"],
          }),
          "```",
        ].join("\n"),
      },
    });
    expect(importRes.statusCode).toBe(200);
    const body = importRes.json<{
      source: string;
      draft: {
        state: string;
        approved_at: string | null;
        facts: { key: string; provenance: string }[];
      };
      imported_keys: string[];
      needs_consent_for: string[];
    }>();
    expect(body.source).toBe("chatgpt");
    expect(body.draft.state).toBe("draft");
    expect(body.draft.approved_at).toBeNull();
    expect(body.imported_keys).toContain("self.city_region");
    expect(body.imported_keys).not.toContain("date.dietary_restrictions");
    expect(body.needs_consent_for).toEqual(["dietary_restrictions"]);
    expect(body.draft.facts.every((f) => f.provenance !== "confirmed")).toBe(true);
  });
});
