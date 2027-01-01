import { inMemoryWaitlistRepository } from "@serendipity/db/waitlist";
import { describe, expect, it } from "vitest";

import { createApi } from "./app.js";
import { sessionCallers } from "./callers.js";
import { READY, captureLogs, fixedReadiness } from "./test-support.js";

const OPERATOR_TOKEN = "waitlist-test-operator-token-0123456789";

describe("WaitlistController & Admin GET /v1/admin/waitlist", () => {
  it("accepts public waitlist joins idempotently, rejects bad emails, and serves operator summary", async () => {
    const logs = captureLogs();
    const waitlist = inMemoryWaitlistRepository();
    const adminRepo = {} as never;
    const running = await createApi({
      env: "test",
      logger: logs.logger,
      readiness: fixedReadiness(READY),
      waitlist,
      admin: {
        repository: adminRepo,
        callers: sessionCallers("test", null),
        adminUserIds: [],
        operatorTokens: [OPERATOR_TOKEN],
      },
    });

    try {
      const bad = await running.app.inject({
        method: "POST",
        url: "/v1/waitlist",
        payload: { email: "not-an-email" },
      });
      expect(bad.statusCode).toBe(400);

      const join1 = await running.app.inject({
        method: "POST",
        url: "/v1/waitlist",
        payload: {
          email: "Alice@Example.com",
          platform: "ios",
          region: "US_SV",
          referral_source: "hn",
        },
      });
      expect(join1.statusCode).toBe(200);
      expect(join1.json()).toMatchObject({
        ok: true,
        status: "joined",
        region: "US_SV",
        platform: "ios",
        region_count: 1,
      });

      const join2 = await running.app.inject({
        method: "POST",
        url: "/v1/waitlist",
        payload: {
          email: "alice@example.com",
          platform: "both",
          region: "US_SF",
          referral_source: "xhs",
        },
      });
      expect(join2.statusCode).toBe(200);
      expect(join2.json()).toMatchObject({
        ok: true,
        status: "updated",
        region: "US_SF",
        platform: "both",
        region_count: 1,
      });

      const unauth = await running.app.inject({
        method: "GET",
        url: "/v1/admin/waitlist",
      });
      expect(unauth.statusCode).toBe(401);

      const summary = await running.app.inject({
        method: "GET",
        url: "/v1/admin/waitlist",
        headers: { authorization: `Bearer ${OPERATOR_TOKEN}` },
      });
      expect(summary.statusCode).toBe(200);
      expect(summary.json()).toMatchObject({
        total: 1,
        by_platform: { both: 1 },
        by_region: { US_SF: 1 },
        by_source: { hn: 1 },
      });
    } finally {
      await running.app.close();
    }
  });
});
