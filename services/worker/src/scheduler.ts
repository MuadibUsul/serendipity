import type { CheckinRepository, InvitationRepository, PaymentRepository } from "@serendipity/db";

import { runMatchingCycle } from "./matching-pipeline.js";
import type {
  MatchingCycleOptions,
  MatchingCycleResult,
  MatchingStore,
} from "./matching-pipeline.js";

export interface SchedulerDeps {
  readonly invitations: InvitationRepository;
  readonly payments: PaymentRepository;
  readonly checkins: CheckinRepository;
  readonly matchingStore: MatchingStore;
  readonly matchingOptions: MatchingCycleOptions;
  readonly cleanupDeletions?: () => Promise<number>;
  readonly now?: () => Date;
  readonly onTick?: (summary: MaintenanceSummary) => void;
  readonly onError?: (error: unknown, step?: string) => void;
}

export interface MaintenanceSummary {
  readonly expiredInvites: number;
  readonly expiredOrders: number;
  readonly openedFeedback: number;
  readonly matching: MatchingCycleResult;
  readonly completedDeletions?: number;
}

const ORDER_TTL_MS = 24 * 60 * 60 * 1000;
const EMPTY_MATCHING_RESULT: MatchingCycleResult = {
  evaluatedPairs: 0,
  createdDates: 0,
  overturned: 0,
};

export async function runMaintenanceTick(deps: SchedulerDeps): Promise<MaintenanceSummary> {
  const now = (deps.now ?? (() => new Date()))();
  let expiredInvites = 0;
  let expiredOrders = 0;
  let openedFeedback = 0;
  let completedDeletions = 0;
  let matching: MatchingCycleResult = EMPTY_MATCHING_RESULT;

  try {
    expiredInvites = await deps.invitations.expireDue(now);
  } catch (error) {
    deps.onError?.(error, "invitations.expireDue");
  }

  try {
    expiredOrders = await deps.payments.expireDueOrders(new Date(now.getTime() - ORDER_TTL_MS));
  } catch (error) {
    deps.onError?.(error, "payments.expireDueOrders");
  }

  try {
    openedFeedback = await deps.checkins.advanceEndedDates(now);
  } catch (error) {
    deps.onError?.(error, "checkins.advanceEndedDates");
  }

  if (deps.cleanupDeletions !== undefined) {
    try {
      completedDeletions = await deps.cleanupDeletions();
    } catch (error) {
      deps.onError?.(error, "privacy.cleanupDeletions");
    }
  }

  try {
    matching = await runMatchingCycle(deps.matchingStore, now, deps.matchingOptions);
  } catch (error) {
    deps.onError?.(error, "matching.runMatchingCycle");
  }

  return {
    expiredInvites,
    expiredOrders,
    openedFeedback,
    matching,
    ...(completedDeletions > 0 ? { completedDeletions } : {}),
  };
}

export function startWorkerLoop(
  deps: SchedulerDeps,
  intervalMs = 30_000,
): { stop(): Promise<void> } {
  let stopped = false;
  let activeRun: Promise<void> | null = null;

  const execute = async () => {
    if (stopped) return;
    try {
      const summary = await runMaintenanceTick(deps);
      deps.onTick?.(summary);
    } catch (error) {
      deps.onError?.(error);
    }
  };

  activeRun = execute().finally(() => {
    activeRun = null;
  });

  const timer = setInterval(() => {
    if (stopped || activeRun !== null) return;
    activeRun = execute().finally(() => {
      activeRun = null;
    });
  }, intervalMs);
  timer.unref();

  return {
    async stop() {
      stopped = true;
      clearInterval(timer);
      if (activeRun !== null) await activeRun;
    },
  };
}
