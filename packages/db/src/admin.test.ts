import type { PaymentProvider } from "@serendipity/payments";
import type pg from "pg";
import { describe, expect, it } from "vitest";

import { pgAdminRepository, pseudonymOf } from "./admin.js";
import type { TransactionPool } from "./audit.js";
import type { Queryable } from "./queryable.js";

const NOW = new Date("2026-12-20T12:00:00.000Z");
const REPORT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const DATE_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";

describe("pgAdminRepository", () => {
  it("records null actor_id + metadata.operator_id when decided by a non-UUID operator token", async () => {
    const auditInserts: {
      actorType: unknown;
      actorId: unknown;
      action: unknown;
      metadataJson: string;
    }[] = [];
    let reportStatus = "open";
    let reportDecision: string | null = null;
    let subjectStatus = "active";

    const query = (sql: string, values: readonly unknown[] = []) => {
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") {
        return Promise.resolve({ rows: [], rowCount: 0 });
      }
      if (sql.includes("INSERT INTO app.audit_events")) {
        auditInserts.push({
          actorType: values[0],
          actorId: values[1],
          action: values[2],
          metadataJson: String(values[6]),
        });
        return Promise.resolve({
          rows: [{ id: `aud-${String(auditInserts.length)}` }],
          rowCount: 1,
        });
      }
      if (sql.includes("FROM app.safety_reports") && sql.includes("FOR UPDATE")) {
        return Promise.resolve({
          rows: [
            {
              id: REPORT_ID,
              date_id: DATE_ID,
              reporter_id: USER_A,
              subject_id: USER_B,
              category: "threat_or_violence",
              risk: "high",
              status: reportStatus,
              decision: reportDecision,
              created_at: NOW,
              decided_at: null,
            },
          ],
          rowCount: 1,
        });
      }
      if (sql.includes("UPDATE app.safety_reports")) {
        reportStatus = String(values[1]);
        reportDecision = String(values[2]);
        return Promise.resolve({ rows: [], rowCount: 1 });
      }
      if (sql.includes("UPDATE app.users") && sql.includes("status = 'suspended'")) {
        subjectStatus = "suspended";
        return Promise.resolve({ rows: [], rowCount: 1 });
      }
      if (sql.includes("SELECT status, match_hold_at FROM app.users")) {
        return Promise.resolve({
          rows: [{ status: subjectStatus, match_hold_at: null }],
          rowCount: 1,
        });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    };

    const client = { query, release: () => undefined } as unknown as pg.PoolClient;
    const pool: TransactionPool & Queryable = {
      query: query as Queryable["query"],
      connect: () => Promise.resolve(client),
    };

    const repo = pgAdminRepository(pool);
    const outcome = await repo.resolveReport({
      reportId: REPORT_ID,
      decision: "uphold",
      reason: "高风险威胁行为核实属实，立即停用账号",
      operatorId: "op_9a8b7c6d5e4f",
      now: NOW,
      traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
    });

    expect(outcome).toEqual({
      kind: "resolved",
      report: {
        id: REPORT_ID,
        dateId: DATE_ID,
        reporterRef: pseudonymOf(USER_A),
        subjectRef: pseudonymOf(USER_B),
        category: "threat_or_violence",
        risk: "high",
        status: "actioned",
        reviewStage: "resolved",
        decision: "suspend",
        effect: { accountSuspended: true, matchHoldActive: false },
        createdAt: NOW,
        decidedAt: NOW,
      },
    });
    expect(auditInserts.length).toBeGreaterThanOrEqual(2);
    for (const audit of auditInserts) {
      expect(audit.actorType).toBe("staff");
      expect(audit.actorId).toBeNull();
      expect(JSON.parse(audit.metadataJson)).toMatchObject({
        operator_id: "op_9a8b7c6d5e4f",
        trace_id: "4bf92f3577b34da6a3ce929d0e0e4736",
      });
    }
  });

  it("refunds 100% across both paid orders on forceMajeureDate even within 1 hour of start time", async () => {
    let dateStatus = "CONFIRMED";
    const refundCalls: { providerOrderId: string; amountMinor: number }[] = [];

    const query = (sql: string, values: readonly unknown[] = []) => {
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") {
        return Promise.resolve({ rows: [], rowCount: 0 });
      }
      if (sql.includes("INSERT INTO app.audit_events")) {
        return Promise.resolve({ rows: [{ id: "aud-1" }], rowCount: 1 });
      }
      if (sql.includes("FROM app.dates") && sql.includes("FOR UPDATE")) {
        return Promise.resolve({
          rows: [
            {
              id: DATE_ID,
              user_a: USER_A,
              user_b: USER_B,
              status: dateStatus,
              machine_version: 1,
              revision: 6,
              machine_context: {
                accepted: { A: true, B: true },
                paymentsOpened: true,
                paid: { A: true, B: true },
                venueConfirmed: true,
                checkedIn: { A: false, B: false },
                heldFrom: null,
                amount_minor: 8_800,
                currency: "CNY",
              },
              // Starts in 20 minutes (user cancel would be 0%, force-majeure must be 100%!).
              start_at: new Date(NOW.getTime() + 20 * 60 * 1_000),
            },
          ],
          rowCount: 1,
        });
      }
      if (sql.includes("FROM app.payment_orders") && sql.includes("FOR UPDATE")) {
        return Promise.resolve({
          rows: [
            {
              id: "ord-a",
              user_id: USER_A,
              amount_minor: "8800",
              currency: "CNY",
              state: "PAID",
              provider_order_id: "prov_a",
            },
            {
              id: "ord-b",
              user_id: USER_B,
              amount_minor: "8800",
              currency: "CNY",
              state: "PAID",
              provider_order_id: "prov_b",
            },
          ],
          rowCount: 1,
        });
      }
      if (sql.includes("UPDATE app.dates")) {
        dateStatus = String(values[1]);
        return Promise.resolve({ rows: [], rowCount: 1 });
      }
      return Promise.resolve({ rows: [], rowCount: 1 });
    };

    const client = { query, release: () => undefined } as unknown as pg.PoolClient;
    const pool: TransactionPool & Queryable = {
      query: query as Queryable["query"],
      connect: () => Promise.resolve(client),
    };

    const provider: PaymentProvider = {
      name: "http-pay",
      createOrder: () => Promise.reject(new Error("unused")),
      queryOrder: () => Promise.reject(new Error("unused")),
      requestRefund: (req) => {
        refundCalls.push({ providerOrderId: req.providerOrderId, amountMinor: req.amountMinor });
        return Promise.resolve({
          providerRefundId: `ref_${req.providerOrderId}`,
          state: "SUCCEEDED",
          settledAt: NOW,
        });
      },
      parseWebhook: () => {
        throw new Error("unused");
      },
    };

    const repo = pgAdminRepository(pool);
    const outcome = await repo.forceMajeureDate({
      dateId: DATE_ID,
      reason: "暴雨橙色预警合作门店停电无法接待，全额退费",
      operatorId: USER_A,
      provider,
      now: NOW,
    });

    expect(outcome).toEqual({
      kind: "cancelled",
      dateId: DATE_ID,
      dateState: "CLOSED",
      refundedOrders: 2,
      totalRefundMinor: 17_600,
      percentage: 100,
      tier: "full_force_majeure",
      participantIds: [USER_A, USER_B],
    });
    expect(refundCalls).toEqual([
      { providerOrderId: "prov_a", amountMinor: 8_800 },
      { providerOrderId: "prov_b", amountMinor: 8_800 },
    ]);
  });
});
