import type { DateState } from "@serendipity/domain";
import type pg from "pg";
import { describe, expect, it } from "vitest";

import type { AuditEvent, AuditedTransaction } from "./audit.js";
import { fileReport } from "./safety.js";

function createFakeSafetyTx(initialDate?: {
  status: DateState;
  machine_version: number;
  revision: number;
  machine_context: Record<string, unknown>;
}) {
  let storedDate = initialDate === undefined ? undefined : { ...initialDate };
  const audits: Omit<AuditEvent, "at" | "traceId">[] = [];

  const tx: AuditedTransaction = {
    db: {
      query<Row extends pg.QueryResultRow = pg.QueryResultRow>(
        text: string,
        values?: unknown[],
      ): Promise<pg.QueryResult<Row>> {
        if (text.startsWith("INSERT INTO app.safety_reports")) {
          return Promise.resolve({
            rows: [{ id: "rep-001" } as unknown as Row],
            rowCount: 1,
          } as pg.QueryResult<Row>);
        }
        if (text.includes("FROM app.dates WHERE id = $1 FOR UPDATE")) {
          return Promise.resolve({
            rows: storedDate === undefined ? [] : ([storedDate] as unknown as Row[]),
            rowCount: storedDate === undefined ? 0 : 1,
          } as pg.QueryResult<Row>);
        }
        if (text.includes("UPDATE app.dates")) {
          if (storedDate !== undefined && values !== undefined) {
            storedDate = {
              ...storedDate,
              status: values[1] as DateState,
              revision: values[2] as number,
              machine_context: JSON.parse(values[3] as string) as Record<string, unknown>,
            };
          }
          return Promise.resolve({ rows: [], rowCount: 1 } as unknown as pg.QueryResult<Row>);
        }
        return Promise.resolve({ rows: [], rowCount: 1 } as unknown as pg.QueryResult<Row>);
      },
    },
    audit(event) {
      audits.push(event);
      return Promise.resolve();
    },
  };

  return {
    tx,
    audits,
    getDate: () => storedDate,
  };
}

describe("fileReport date state transitions on high-risk reports", () => {
  const NOW = new Date("2026-12-29T00:55:00Z");

  it("places an active CONFIRMED date into SAFETY_HOLD while preserving shared machine_context keys", async () => {
    const h = createFakeSafetyTx({
      status: "CONFIRMED",
      machine_version: 1,
      revision: 3,
      machine_context: {
        meeting_plan: {
          domain: "scifi_tech",
          exchangeIndex: 0,
          thread: "pages",
          tips: { A: "reply_bookstore", B: "ask_bookstore" },
        },
        auras: { A: "warm_linen", B: "dusk_iris" },
        venueConfirmed: true,
      },
    });

    const filed = await fileReport(h.tx, {
      reporterId: "11111111-1111-4111-8111-111111111111",
      subjectId: "22222222-2222-4222-8222-222222222222",
      dateId: "33333333-3333-4333-8333-333333333333",
      category: "threat_or_violence",
      details: "felt unsafe",
      now: NOW,
    });

    expect(filed).toEqual({ id: "rep-001", risk: "high" });
    const updated = h.getDate();
    expect(updated?.status).toBe("SAFETY_HOLD");
    expect(updated?.revision).toBe(4);
    expect(updated?.machine_context["heldFrom"]).toBe("CONFIRMED");
    expect(updated?.machine_context["meeting_plan"]).toBeDefined();
    expect(updated?.machine_context["auras"]).toEqual({ A: "warm_linen", B: "dusk_iris" });
    expect(h.audits.some((a) => a.action === "date.safety_hold.placed")).toBe(true);
  });

  it("cancels a pre-payment INVITED date to CANCELLED_BEFORE_PAYMENT and leaves CLOSED dates unchanged", async () => {
    const invited = createFakeSafetyTx({
      status: "INVITED",
      machine_version: 1,
      revision: 1,
      machine_context: {},
    });
    await fileReport(invited.tx, {
      reporterId: "11111111-1111-4111-8111-111111111111",
      subjectId: "22222222-2222-4222-8222-222222222222",
      dateId: "44444444-4444-4444-8444-444444444444",
      category: "stalking",
      details: null,
      now: NOW,
    });
    expect(invited.getDate()?.status).toBe("CANCELLED_BEFORE_PAYMENT");
    expect(invited.audits.some((a) => a.action === "date.safety.cancelled")).toBe(true);

    const closed = createFakeSafetyTx({
      status: "CLOSED",
      machine_version: 1,
      revision: 5,
      machine_context: {},
    });
    await fileReport(closed.tx, {
      reporterId: "11111111-1111-4111-8111-111111111111",
      subjectId: "22222222-2222-4222-8222-222222222222",
      dateId: "55555555-5555-4555-8555-555555555555",
      category: "sexual_misconduct",
      details: null,
      now: NOW,
    });
    expect(closed.getDate()?.status).toBe("CLOSED");
    expect(closed.getDate()?.revision).toBe(5);
  });
});
