import { describe, expect, it, vi } from "vitest";

import { createHttpIdentityProvider } from "./http-provider.js";
import { CallbackRejected, signCallback } from "./provider.js";

const SUBJECT = "11111111-1111-4111-8111-111111111111";
const SECRET = "identity-webhook-signing-secret-0123456789";

describe("createHttpIdentityProvider", () => {
  it("refuses fake name or empty credentials", () => {
    expect(() =>
      createHttpIdentityProvider({
        name: "fake",
        endpoint: "https://id.example.test",
        apiKey: "key",
        callbackSecret: SECRET,
      }),
    ).toThrow();
  });

  it("starts a session and queries result while stripping vendor PII", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            provider_ref: "kyc_ref_12345678",
            url: "https://id.example.test/flow/kyc_ref_12345678",
            expires_at: "2026-11-22T00:00:00.000Z",
          }),
          { status: 201 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            provider_ref: "kyc_ref_12345678",
            subject: SUBJECT,
            status: "verified",
            age_verified: true,
            real_person_verified: true,
            checked_at: "2026-11-21T12:00:00.000Z",
            expires_at: "2027-11-21T12:00:00.000Z",
            full_name: "Should Be Dropped",
            id_number: "440100199901011234",
            birth_date: "1999-01-01",
          }),
          { status: 200 },
        ),
      );

    const provider = createHttpIdentityProvider({
      name: "aliyun-kyc",
      endpoint: "https://id.example.test/",
      apiKey: "api-key-123",
      callbackSecret: SECRET,
      fetchImpl: fetchMock,
    });

    const session = await provider.start(SUBJECT);
    expect(session.providerRef).toBe("kyc_ref_12345678");
    expect(session.url).toBe("https://id.example.test/flow/kyc_ref_12345678");

    const verdict = await provider.result("kyc_ref_12345678");
    expect(verdict).toEqual({
      providerRef: "kyc_ref_12345678",
      subject: SUBJECT,
      status: "verified",
      ageVerified: true,
      realPersonVerified: true,
      checkedAt: new Date("2026-11-21T12:00:00.000Z"),
      expiresAt: new Date("2027-11-21T12:00:00.000Z"),
    });
    expect("full_name" in verdict).toBe(false);
    expect("id_number" in verdict).toBe(false);
  });

  it("verifies signed callbacks and rejects tampered or stale payloads", () => {
    const provider = createHttpIdentityProvider({
      name: "aliyun-kyc",
      endpoint: "https://id.example.test",
      apiKey: "api-key-123",
      callbackSecret: SECRET,
    });
    const now = new Date("2026-11-21T12:00:00.000Z");
    const body = JSON.stringify({
      provider_ref: "kyc_ref_12345678",
      subject: SUBJECT,
      status: "verified",
      age_verified: true,
      real_person_verified: true,
      checked_at: now.toISOString(),
      expires_at: null,
      document_no: "MUST_DROP",
    });
    const sig = signCallback(SECRET, body, now);

    const parsed = provider.parseCallback({ "X-Signature": sig }, body, now);
    expect(parsed.status).toBe("verified");
    expect("document_no" in parsed).toBe(false);

    expect(() => provider.parseCallback({ "x-signature": sig }, `${body} `, now)).toThrow(
      CallbackRejected,
    );
    expect(() =>
      provider.parseCallback({ "x-signature": sig }, body, new Date(now.getTime() + 400_000)),
    ).toThrow(CallbackRejected);
  });
});
