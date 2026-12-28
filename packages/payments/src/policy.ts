import { createHash } from "node:crypto";

export type RefundReason =
  "user_cancel" | "venue_unavailable" | "safety_hold" | "dispute_resolved" | "expired";

export type RefundTier = "full_force_majeure" | "full_24h" | "half_2h_to_24h" | "none_under_2h";

export interface RefundDecision {
  readonly refundMinor: number;
  readonly percentage: 0 | 50 | 100;
  readonly tier: RefundTier;
}

const HOUR_MS = 60 * 60 * 1000;

/**
 * Deterministic idempotency key (`hash(date_id, user_id, operation, version)`).
 * Guarantees at-most-once payment or refund creation across retries.
 */
export function idempotencyKey(
  dateId: string,
  userId: string,
  operation: string,
  operationVersion = 1,
): string {
  return createHash("sha256")
    .update(`${dateId}:${userId}:${operation}:${String(operationVersion)}`)
    .digest("hex");
}

/**
 * Tiered cancellation & refund rule (ARCH-001 §8.2):
 * - Venue failure or safety hold: 100% refund unconditionally.
 * - > 24h before date start: 100% refund.
 * - 2h to 24h before date start: 50% refund.
 * - < 2h before date start: 0% refund.
 */
export function decideRefundPolicy(input: {
  readonly amountMinor: number;
  readonly startsAt: Date;
  readonly cancelledAt: Date;
  readonly reason: RefundReason;
}): RefundDecision {
  if (!Number.isInteger(input.amountMinor) || input.amountMinor < 0) {
    throw new Error("amountMinor must be a non-negative integer");
  }
  if (input.reason === "venue_unavailable" || input.reason === "safety_hold") {
    return { refundMinor: input.amountMinor, percentage: 100, tier: "full_force_majeure" };
  }
  const hoursUntil = (input.startsAt.getTime() - input.cancelledAt.getTime()) / HOUR_MS;
  if (hoursUntil > 24) {
    return { refundMinor: input.amountMinor, percentage: 100, tier: "full_24h" };
  }
  if (hoursUntil >= 2) {
    return {
      refundMinor: Math.floor(input.amountMinor / 2),
      percentage: 50,
      tier: "half_2h_to_24h",
    };
  }
  return { refundMinor: 0, percentage: 0, tier: "none_under_2h" };
}

export function cancellationRuleSummary(currency = "USD"): string {
  if (currency === "CNY") {
    return "开始前 24 小时以上取消全额退款；2–24 小时退 50%；2 小时内取消不退款；场地或安全原因无条件全额退款。";
  }
  return "100% refund >24h before start; 50% refund 2–24h before; non-refundable within 2h; 100% refund for venue or safety cancellations.";
}
