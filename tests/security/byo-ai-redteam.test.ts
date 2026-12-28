import { afterEach, describe, expect, it } from "vitest";

import { signPaymentWebhook } from "@serendipity/payments";

import { DEV_CALLER_HEADER } from "../../services/api/src/callers.js";
import { createFullStackHarness } from "../support/full-stack-harness.js";
import type { FullStackHarness } from "../support/full-stack-harness.js";

const ALICE = "11111111-1111-4111-8111-111111111111";
const BOB = "22222222-2222-4222-8222-222222222222";

let harness: FullStackHarness | undefined;

afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

describe("Round 3 BYO-AI (ChatGPT / Claude import) security, data sovereignty & empirical calibration red-team", () => {
  it("requires authentication on GET /v1/interview/import-prompt & POST /v1/interview/import-external, sets Cache-Control: no-store, and exports zero-PII bilingual prompts", async () => {
    harness = await createFullStackHarness({ env: "prod" });
    const h = harness;

    const unauthPrompt = await h.api.app.inject({
      method: "GET",
      url: "/v1/interview/import-prompt",
    });
    expect(unauthPrompt.statusCode).toBe(401);

    const unauthImport = await h.api.app.inject({
      method: "POST",
      url: "/v1/interview/import-external",
      payload: { raw_text: '{"self.city_region":"US_NYC"}', source: "chatgpt" },
    });
    expect(unauthImport.statusCode).toBe(401);

    // Sign in a real user in prod
    await h.api.app.inject({
      method: "POST",
      url: "/v1/auth/code",
      payload: { phone: "+14155552671" },
    });
    const code = h.sentSms[h.sentSms.length - 1]?.code ?? "";
    const sess = await h.api.app.inject({
      method: "POST",
      url: "/v1/auth/session",
      payload: { phone: "+14155552671", code },
    });
    expect(sess.statusCode).toBe(200);
    const token = sess.json<{ access_token: string }>().access_token;

    const promptRes = await h.api.app.inject({
      method: "GET",
      url: "/v1/interview/import-prompt",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(promptRes.statusCode).toBe(200);
    expect(promptRes.headers["cache-control"]).toBe("no-store");

    const bundle = promptRes.json<{
      version: string;
      prompt_zh: string;
      prompt_en: string;
      expected_keys: string[];
    }>();
    expect(bundle.version).toBe("byo-ai-v2");
    expect(bundle.prompt_zh.length).toBeGreaterThan(80);
    expect(bundle.prompt_en.length).toBeGreaterThan(80);
    // Explicitly instructs external AI to omit real names, employers, phone numbers, addresses
    expect(bundle.prompt_en.toLowerCase()).toMatch(/name|phone|address|employer/);
    expect(bundle.expected_keys).toContain("self.city_region");
    expect(bundle.expected_keys).toContain("self.gender");
    expect(bundle.expected_keys).toContain("seeking.genders");
    expect(bundle.expected_keys).toContain("self.birth_year");
    // Round 4 Socratic latent psychology keys
    for (const key of [
      "self.attachment_style",
      "self.conflict_repair",
      "self.conversation_depth",
      "self.novelty_drive",
    ]) {
      expect(bundle.expected_keys).toContain(key);
    }
  });

  it("stages ChatGPT/Claude JSON & prose portraits strictly into unapproved draft (never auto-approved), clamps midnight windows to 10:00–21:30, strips PII/unknown/__proto__ keys, and enforces dietary_restrictions consent", async () => {
    harness = await createFullStackHarness({ env: "test" });
    const h = harness;
    h.ensureUser(ALICE);

    // 1. Hostile ChatGPT markdown block containing:
    //    - Real name, employer, phone, SSN, home address, unknown keys
    //    - Attempted provenance spoofing ("confirmed")
    //    - Late-night/early-morning availability (`01:00–04:00` and `18:00–23:30`)
    //    - Unconsented `date.dietary_restrictions: ["nut_allergy", "vegan"]`
    const hostileChatGptResponse = [
      "Here is your dating soul portrait based on our conversations:",
      "```json",
      JSON.stringify(
        {
          full_name: "Alice Zhang 张小雅",
          employer: "DeepMind San Francisco",
          phone: "+1 (415) 555-9988",
          ssn: "123-45-6789",
          home_address: "742 Evergreen Terrace, Apt 4B",
          secret_admin_flag: true,
          provenance: "confirmed",
          "self.city_region": "US_SF",
          "self.gender": "woman",
          "seeking.genders": ["man"],
          "self.birth_year": 1997,
          "self.relationship_goal": "long_term",
          "seeking.relationship_goals": ["long_term", "open_to_long_term"],
          "seeking.age_range": { min: 26, max: 35 },
          "date.budget_per_person": { currency: "USD", max_minor: 3500 },
          "self.availability": [
            { day: "fri", from: "01:00", to: "04:00" }, // Pure 凌晨 -> must be dropped!
            { day: "sat", from: "14:00", to: "23:30" }, // Must clamp end to <= 21:30!
          ],
          "self.interests": ["coffee", "art", "hiking", "Call me at 415-555-9988"],
          "self.social_energy": "calm_intimate",
          "self.smoking": "never",
          "date.dietary_restrictions": ["nut_allergy", "vegan"],
        },
        null,
        2,
      ),
      "```",
    ].join("\n");

    const importRes = await h.api.app.inject({
      method: "POST",
      url: "/v1/interview/import-external",
      headers: { [DEV_CALLER_HEADER]: ALICE },
      payload: { raw_text: hostileChatGptResponse, source: "chatgpt" },
    });
    expect(importRes.statusCode).toBe(200);
    expect(importRes.headers["cache-control"]).toBe("no-store");

    const body = importRes.json<{
      source: string;
      draft: {
        state: string;
        approved_at: string | null;
        facts: { key: string; value: unknown; provenance: string }[];
      };
      imported_keys: string[];
      ignored_count: number;
      needs_consent_for: string[];
      ready_to_approve: boolean;
      missing_required: string[];
    }>();

    expect(body.source).toBe("chatgpt");
    // Draft-only staging: NEVER auto-approved without explicit user confirmation & approve click!
    expect(body.draft.state).toBe("draft");
    expect(body.draft.approved_at).toBeNull();
    expect(body.ignored_count).toBeGreaterThan(0);

    // Every imported fact has `provenance: "explicit"`, NEVER `"confirmed"`
    expect(body.draft.facts.every((f) => f.provenance === "explicit")).toBe(true);

    // `GET /v1/profile` confirms `approved` is still null!
    const profileCheck = await h.api.app.inject({
      method: "GET",
      url: "/v1/profile",
      headers: { [DEV_CALLER_HEADER]: ALICE },
    });
    expect(profileCheck.json<{ approved: unknown }>().approved).toBeNull();

    // Unconsented `date.dietary_restrictions` was NOT stored and was reported in `needs_consent_for`
    expect(body.needs_consent_for).toContain("dietary_restrictions");
    expect(body.draft.facts.some((f) => f.key === "date.dietary_restrictions")).toBe(false);

    // Pure 01:00–04:00 window was dropped and 14:00–23:30 was clamped to <= 21:30!
    const availFact = body.draft.facts.find((f) => f.key === "self.availability");
    expect(availFact).toBeDefined();
    const availWindows = availFact?.value as { day: string; from: string; to: string }[];
    expect(availWindows.some((w) => w.day === "fri")).toBe(false);
    expect(availWindows).toContainEqual({ day: "sat", from: "14:00", to: "21:30" });

    // Zero PII keys or raw phone/SSN/employer/name leaked into stored draft JSON
    const serializedDraft = JSON.stringify(body.draft);
    for (const pii of [
      "Alice Zhang",
      "张小雅",
      "DeepMind",
      "415-555-9988",
      "555-9988",
      "123-45-6789",
      "Evergreen Terrace",
      "secret_admin_flag",
    ]) {
      expect(serializedDraft).not.toContain(pii);
    }

    // 2. Raw `__proto__` injection inside `POST /v1/interview/import-external` body OR inside `raw_text`
    const topLevelProto = await h.api.app.inject({
      method: "POST",
      url: "/v1/interview/import-external",
      headers: {
        "content-type": "application/json",
        [DEV_CALLER_HEADER]: ALICE,
      },
      payload:
        '{"__proto__":{"approved":true,"polluted":"yes"},"raw_text":"{\\"self.city_region\\":\\"US_SF\\"}"}',
    });
    expect(topLevelProto.statusCode).toBe(400);

    const embeddedProto = await h.api.app.inject({
      method: "POST",
      url: "/v1/interview/import-external",
      headers: { [DEV_CALLER_HEADER]: ALICE },
      payload: {
        source: "claude",
        raw_text:
          '{"__proto__":{"polluted":"yes"},"constructor":{"prototype":{"polluted":"yes"}},"self.social_energy":"balanced"}',
      },
    });
    expect(embeddedProto.statusCode).toBeLessThan(500);
    expect(Object.prototype).not.toHaveProperty("polluted");

    // 3. Grant `dietary_restrictions` consent -> re-importing stores `date.dietary_restrictions` cleanly
    const grantRes = await h.api.app.inject({
      method: "PUT",
      url: "/v1/privacy/consents/dietary_restrictions",
      headers: { [DEV_CALLER_HEADER]: ALICE },
    });
    expect(grantRes.statusCode).toBe(200);

    const claudeImport = await h.api.app.inject({
      method: "POST",
      url: "/v1/interview/import-external",
      headers: { [DEV_CALLER_HEADER]: ALICE },
      payload: {
        source: "claude",
        raw_text: JSON.stringify({
          portrait: {
            "date.dietary_restrictions": ["nut_allergy", "vegan"],
          },
        }),
      },
    });
    expect(claudeImport.statusCode).toBe(200);
    const afterConsentFacts = claudeImport.json<{
      draft: { facts: { key: string; value: unknown }[] };
    }>().draft.facts;
    expect(afterConsentFacts).toContainEqual(
      expect.objectContaining({
        key: "date.dietary_restrictions",
        value: ["nut_allergy", "vegan"],
      }),
    );

    // 4. Claude natural-language prose fallback also extracts clean proposals without 500s
    const proseRes = await h.api.app.inject({
      method: "POST",
      url: "/v1/interview/import-external",
      headers: { [DEV_CALLER_HEADER]: BOB },
      payload: {
        source: "claude",
        raw_text:
          "I live in New York (NYC), looking for a serious long-term relationship, free Saturday afternoon 14:00 to 18:00, seeking ages 25 to 34, budget around $30 USD, love specialty coffee and art museums.",
      },
    });
    expect(proseRes.statusCode).toBe(200);
    const proseKeys = proseRes.json<{ imported_keys: string[] }>().imported_keys;
    expect(proseKeys).toContain("self.city_region");
  });

  it("records sovereign post-date empirical chemistry signals (feedback.chemistry_recorded) on POST /v1/dates/:id/feedback without leaking private votes", async () => {
    harness = await createFullStackHarness({ env: "test" });
    const h = harness;
    const seeded = h.seedInvitedDate({ userA: ALICE, userB: BOB });

    for (const user of [ALICE, BOB]) {
      await h.api.app.inject({
        method: "POST",
        url: `/v1/dates/${seeded.id}/accept`,
        headers: { [DEV_CALLER_HEADER]: user },
      });
    }
    for (const [idx, user] of [ALICE, BOB].entries()) {
      const ordRes = await h.api.app.inject({
        method: "POST",
        url: `/v1/dates/${seeded.id}/payment`,
        headers: { [DEV_CALLER_HEADER]: user },
      });
      const ordId = ordRes.json<{ order: { provider_order_id: string } }>().order.provider_order_id;
      const whBody = JSON.stringify({
        event_id: `evt_chem_paid_${String(idx)}`,
        event_type: "payment.succeeded",
        provider_order_id: ordId,
        amount_minor: 8_800,
        currency: "CNY",
        occurred_at: h.now().toISOString(),
      });
      await h.api.app.inject({
        method: "POST",
        url: `/v1/payments/webhook/${h.paymentProvider.name}`,
        headers: {
          "content-type": "application/json",
          "x-signature": signPaymentWebhook(h.webhookSecret, whBody, h.now()),
        },
        payload: whBody,
      });
    }
    for (const user of [ALICE, BOB]) {
      const pass = await h.api.app.inject({
        method: "GET",
        url: `/v1/dates/${seeded.id}/checkin`,
        headers: { [DEV_CALLER_HEADER]: user },
      });
      const code = pass.json<{ checkin_code: string }>().checkin_code;
      await h.api.app.inject({
        method: "POST",
        url: `/v1/dates/${seeded.id}/checkin`,
        headers: { [DEV_CALLER_HEADER]: user },
        payload: { code },
      });
    }

    h.endDateAndOpenFeedback(seeded.id);

    // Alice votes yes (comfort 5), Bob votes no (comfort 4) -> non-mutual: Alice must NOT learn Bob said no!
    const fbA = await h.api.app.inject({
      method: "POST",
      url: `/v1/dates/${seeded.id}/feedback`,
      headers: { [DEV_CALLER_HEADER]: ALICE },
      payload: { felt_safe: true, comfort: 5, wants_to_continue: true },
    });
    expect(fbA.statusCode).toBe(200);
    expect(fbA.json()).toEqual({ status: "thanks" });

    const fbB = await h.api.app.inject({
      method: "POST",
      url: `/v1/dates/${seeded.id}/feedback`,
      headers: { [DEV_CALLER_HEADER]: BOB },
      payload: { felt_safe: true, comfort: 4, wants_to_continue: false },
    });
    expect(fbB.statusCode).toBe(200);
    expect(fbB.json()).toEqual({ status: "closed" });

    // Alice's view stays `"thanks"` until window close so she doesn't even learn the moment Bob voted no (ADR-0019)
    const viewA = await h.api.app.inject({
      method: "GET",
      url: `/v1/dates/${seeded.id}/feedback`,
      headers: { [DEV_CALLER_HEADER]: ALICE },
    });
    expect(viewA.json()).toEqual({ status: "thanks" });

    // Sovereign empirical chemistry audit captured both offline attendance & comfort signals
    expect(h.chemistryAudits).toHaveLength(2);
    expect(h.chemistryAudits[0]).toMatchObject({
      action: "feedback.chemistry_recorded",
      dateId: seeded.id,
      comfortTier: "high",
      safetyClear: true,
      bilateralComplete: false,
      mutualChemistry: false,
    });
    expect(h.chemistryAudits[1]).toMatchObject({
      action: "feedback.chemistry_recorded",
      dateId: seeded.id,
      comfortTier: "high",
      safetyClear: true,
      bilateralComplete: true,
      mutualChemistry: false,
    });
  });
});
