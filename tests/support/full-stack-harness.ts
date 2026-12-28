import { randomUUID } from "node:crypto";

import { createLocalInterviewProvider } from "@serendipity/ai-adapters";
import type { InterviewProvider } from "@serendipity/ai-adapters";
import { createAuthService, createHasher } from "@serendipity/auth";
import type { AuthRepository, AuthService, SmsProvider } from "@serendipity/auth";
import { DEPLOYED } from "@serendipity/config";
import type { Environment } from "@serendipity/config";
import { SCOPES } from "@serendipity/consent";
import type { ScopeId } from "@serendipity/consent";
import type {
  AccountRepository,
  AdminAnalyticsView,
  AdminAuditEventView,
  AdminDateView,
  AdminDbOverview,
  AdminReportView,
  AdminRepository,
  AdminUserView,
  AdminVenueStatus,
  AdminVenueView,
  CheckinOutcome,
  CheckinRepository,
  ConsentAdminRepository,
  ConsentScopeStatus,
  DispatchedPushEnvelope,
  FeedbackRepository,
  ForceMajeureOutcome,
  HomeRepository,
  HomeSnapshot,
  InterviewRepository,
  InvitationRepository,
  OwnReport,
  PaymentOrderSummary,
  PaymentRepository,
  ProfileRepository,
  ProfileVersion,
  PushNotifier,
  PushTokenLookup,
  RefundSummary,
  RelationshipRepository,
  ResolveReportOutcome,
  RevealRepository,
  SafetyRepository,
  SetUserStatusOutcome,
  SetVenueStatusOutcome,
} from "@serendipity/db";
import { pseudonymOf } from "@serendipity/db/admin";
import { deriveCheckinCode } from "@serendipity/db/checkins";
import type {
  AgentMemoryRepository,
  AgentMemoryTier,
  NewAgentMemory,
  StoredAgentMemory,
} from "@serendipity/db/memory";
import { ProfileNotApprovable } from "@serendipity/db/profile";
import { createNoopPushNotifier } from "@serendipity/db/push";
import { inMemoryProductTelemetryRepository } from "@serendipity/db/telemetry";
import type { InMemoryProductTelemetryRepository } from "@serendipity/db/telemetry";
import { createDate, transition } from "@serendipity/domain";
import type { Actor, DateEvent, DateRecord, DateState, Party } from "@serendipity/domain";
import { feedbackView, isMutual, submitRefusal } from "@serendipity/feedback";
import type { FeedbackAnswer } from "@serendipity/feedback";
import {
  createFakeIdentityProvider,
  createHttpIdentityProvider,
  createIdentityService,
  eligibility,
  pauseRefusal,
  resumeCheck,
} from "@serendipity/identity";
import type { AccountState, Attestation, PauseReason } from "@serendipity/identity";
import {
  CURATED_AURA_IDS,
  DEFAULT_SAFETY_BADGE,
  PRE_CONNECT_AURA,
  decideAnswer,
  expireInvitations,
  isCuratedAuraId,
  meetingFor,
  openInvitations,
} from "@serendipity/invitations";
import type {
  ChemistryArchetype,
  CuratedAuraId,
  InvitationRecord,
  InviteStatus,
  MeetingPlan,
  PersonalAuraId,
  SafeVenueCategory,
} from "@serendipity/invitations";
import {
  LATENT_AXES,
  createInitialPreferencePosterior,
  detectPreferenceDivergence,
  isSafeDateTimeWindow,
  resolveCounterpartAuraFallback,
  resolvePersonalAura,
  timeZoneForRegion,
  updatePreferencePosterior,
} from "@serendipity/matching";
import type {
  LatentAxis,
  LatentVector8D,
  PreferencePosteriorState,
  SubtextSignal,
} from "@serendipity/matching";
import {
  PAYMENT_LIFECYCLE,
  REFUND_LIFECYCLE,
  cancellationRuleSummary,
  createHttpPaymentProvider,
  createSandboxPaymentProvider,
  decideRefundPolicy,
  idempotencyKey,
} from "@serendipity/payments";
import type {
  PaymentProvider,
  PaymentState,
  RefundState,
  RefundTier,
  SandboxPaymentProvider,
} from "@serendipity/payments";
import { createPrivacyService } from "@serendipity/privacy";
import type { DeletionReceipt, PersonalExport, PrivacyRepository } from "@serendipity/privacy";
import { NO_FACTS, missingForScheduling, missingRequired } from "@serendipity/profile";
import type { Facts } from "@serendipity/profile";
import { redactFields } from "@serendipity/redact";
import {
  chatRefusal,
  contactView,
  deckOf,
  faceDown,
  flipRefusal,
  mayWithdraw,
  startOfDay,
  stillShown,
} from "@serendipity/relationships";
import type { Card, Category, ContactCard } from "@serendipity/relationships";
import { effectOf, reporterView, riskOf } from "@serendipity/safety";
import type {
  Category as SafetyCategory,
  Decision as SafetyDecision,
  ReportState,
} from "@serendipity/safety";

import { createApi } from "../../services/api/src/app.js";
import type { Api as RunningApi, RateLimitOptions } from "../../services/api/src/app.js";
import { sessionCallers } from "../../services/api/src/callers.js";
import { READY, captureLogs, fixedReadiness } from "../../services/api/src/test-support.js";

export interface SentSms {
  readonly phoneE164: string;
  readonly code: string;
}

interface PendingCode {
  readonly codeHash: string;
  readonly expiresAt: Date;
  readonly sentAt: Date;
  attempts: number;
}

interface StoredSession {
  readonly familyId: string;
  readonly userId: string;
  accessHash: string;
  accessExpiresAt: Date;
  refreshHash: string;
  refreshExpiresAt: Date;
  revoked: boolean;
  refreshSpent: boolean;
}

interface UserState {
  readonly id: string;
  status: AccountState;
  pausedReason: PauseReason | null;
  matchHoldAt: Date | null;
  readonly createdAt: Date;
  readonly consents: Map<ScopeId, { version: number; grantedAt: Date }>;
  readonly attestations: Attestation[];
  draft: ProfileVersion | undefined;
  approved: ProfileVersion | undefined;
  nextVersion: number;
  readonly pushTokens: { platform: "ios" | "android" | "web"; token: string }[];
  deckSettings: { excluded: Category[]; included: Category[] };
  deletion: DeletionReceipt | null;
  readonly mediaAssetIds: string[];
}

export interface StoredOrder {
  readonly id: string;
  readonly dateId: string;
  readonly userId: string;
  readonly amountMinor: number;
  readonly currency: string;
  state: PaymentState;
  readonly provider: string;
  readonly providerOrderId: string | null;
  readonly checkoutUrl: string | null;
  paidAt: Date | null;
  readonly createdAt: Date;
}

export interface StoredRefund {
  readonly id: string;
  readonly orderId: string;
  readonly amountMinor: number;
  state: RefundState;
  readonly reason: string;
  readonly providerRefundId: string;
  settledAt: Date | null;
}

export interface StoredDate {
  readonly id: string;
  readonly userA: string;
  readonly userB: string;
  record: DateRecord;
  readonly inviteA: { status: InviteStatus; expiresAt: Date; respondedAt: Date | null };
  readonly inviteB: { status: InviteStatus; expiresAt: Date; respondedAt: Date | null };
  startsAt: Date;
  endsAt: Date;
  readonly region: string;
  readonly timeZone: string;
  readonly venueName: string;
  readonly venueAddress: string;
  readonly venueCategory: SafeVenueCategory;
  readonly venueNeighborhood: string | null;
  readonly isPublicSpace: true;
  readonly safetyBadge: string;
  readonly safeHoursVerified: boolean;
  readonly matchReasons: readonly string[];
  readonly chemistryArchetype: ChemistryArchetype | null;
  readonly icebreakerQuestion: string | null;
  readonly meetingPlan: MeetingPlan | null;
  /** Internal-only 8D latent vectors per party (never serialized to clients). */
  readonly latentVectors: { readonly A: LatentVector8D | null; readonly B: LatentVector8D | null };
  readonly amountMinor: number;
  readonly currency: string;
  readonly feedback: Map<string, FeedbackAnswer>;
}

/** Purgeable first-party long-term memory vault mirroring `@serendipity/db/memory` semantics. */
export interface HarnessMemoryVault extends AgentMemoryRepository {
  peekPosterior(userId: string): PreferencePosteriorState | null;
  peekMemories(userId: string): readonly StoredAgentMemory[];
  purgeUser(userId: string): void;
  profileCount(): number;
  episodicCount(): number;
  divergenceCount(): number;
}

function createHarnessMemoryVault(): HarnessMemoryVault {
  const posteriors = new Map<string, PreferencePosteriorState>();
  const memories = new Map<string, StoredAgentMemory[]>();

  const appendSync = (
    userId: string,
    entries: readonly NewAgentMemory[],
    now: Date,
  ): StoredAgentMemory[] => {
    const created: StoredAgentMemory[] = entries.map((entry) => ({
      id: randomUUID(),
      userId,
      tier: entry.tier,
      axis: entry.axis.trim().slice(0, 64) || "social_energy",
      summaryRedacted: entry.summary.trim().slice(0, 500),
      signalWeight: Number(Math.min(1, Math.max(-1, entry.signalWeight)).toFixed(4)),
      confidence: Number(Math.min(1, Math.max(0, entry.confidence)).toFixed(4)),
      sourceType: entry.sourceType,
      sourceRef: typeof entry.sourceRef === "string" ? entry.sourceRef : null,
      createdAt: now,
    }));
    memories.set(userId, [...created, ...(memories.get(userId) ?? [])]);
    return created;
  };

  const vault: HarnessMemoryVault = {
    getPosterior(userId) {
      return Promise.resolve(posteriors.get(userId) ?? null);
    },
    upsertPosterior(userId, state) {
      posteriors.set(userId, state);
      return Promise.resolve();
    },
    initializeOrSyncFromProfile(userId, facts, subtext) {
      const existing = posteriors.get(userId) ?? null;
      const fresh = createInitialPreferencePosterior(facts, subtext);
      if (existing === null || existing.observationCount === 0) {
        posteriors.set(userId, fresh);
        return Promise.resolve(fresh);
      }
      const draft: PreferencePosteriorState = { ...existing, statedMean: fresh.statedMean };
      const div = detectPreferenceDivergence(draft);
      const synced = { ...draft, divergenceScore: div.score, divergenceInsight: div.insight };
      posteriors.set(userId, synced);
      return Promise.resolve(synced);
    },
    appendMemories(userId, entries, now) {
      return Promise.resolve(appendSync(userId, entries, now));
    },
    listMemories(
      userId,
      options: { readonly tier?: AgentMemoryTier; readonly limit?: number } = {},
    ) {
      const list = memories.get(userId) ?? [];
      const filtered =
        options.tier === undefined ? list : list.filter((m) => m.tier === options.tier);
      return Promise.resolve(filtered.slice(0, Math.min(200, Math.max(1, options.limit ?? 50))));
    },
    recordObservation(input) {
      const base =
        posteriors.get(input.userId) ?? createInitialPreferencePosterior(input.facts ?? {}, []);
      const updated = updatePreferencePosterior(base, input.observation);
      posteriors.set(input.userId, updated);
      if (input.observation.kind === "post_date_feedback") {
        const obs = input.observation;
        const positive =
          obs.feltSafe &&
          (obs.wantsToContinue ||
            obs.feltUnexpectedSpark === true ||
            (obs.comfort >= 4 && obs.energyAfter !== "drained"));
        let dominant = 0;
        for (let d = 1; d < 8; d += 1) {
          if (
            Math.abs(obs.counterpartLatent[d] ?? 0) > Math.abs(obs.counterpartLatent[dominant] ?? 0)
          ) {
            dominant = d;
          }
        }
        const axis =
          detectPreferenceDivergence(updated).dominantAxis ??
          LATENT_AXES[dominant] ??
          "social_energy";
        appendSync(
          input.userId,
          [
            {
              tier: "episodic_outcome",
              axis,
              summary: positive ? `约会后正向共鸣强化 · ${axis}` : `约会后反向消耗校准 · ${axis}`,
              signalWeight: positive ? 0.8 : -0.75,
              confidence:
                obs.feltUnexpectedSpark === true || obs.energyAfter === "drained" ? 0.92 : 0.8,
              sourceType: "post_date_feedback",
              sourceRef: input.sourceRef ?? null,
            },
          ],
          input.now,
        );
      }
      return Promise.resolve(updated);
    },
    peekPosterior(userId) {
      return posteriors.get(userId) ?? null;
    },
    peekMemories(userId) {
      return [...(memories.get(userId) ?? [])];
    },
    purgeUser(userId) {
      posteriors.delete(userId);
      memories.delete(userId);
    },
    profileCount() {
      return posteriors.size;
    },
    episodicCount() {
      let total = 0;
      for (const list of memories.values()) {
        total += list.filter((m) => m.tier === "episodic_outcome").length;
      }
      return total;
    },
    divergenceCount() {
      return [...posteriors.values()].filter((p) => p.divergenceInsight !== null).length;
    },
  };
  return vault;
}

interface StoredRelationship {
  readonly id: string;
  readonly dateId: string;
  readonly userA: string;
  readonly userB: string;
  readonly createdAt: Date;
  mutual: boolean;
  left: boolean;
  blocked: boolean;
  readonly messages: { id: string; senderId: string; body: string; sentAt: Date }[];
  readonly contacts: Map<string, ContactCard>;
  readonly flips: { viewerId: string; card: Card; flippedAt: Date }[];
}

interface StoredSafetyReport {
  readonly id: string;
  readonly dateId: string;
  readonly reporterId: string;
  readonly subjectId: string;
  readonly category: SafetyCategory;
  readonly details: string | null;
  readonly createdAt: Date;
  state: ReportState;
  decision: SafetyDecision | null;
  decidedAt: Date | null;
  decidedBy: string | null;
  underReview: boolean;
}

export interface StaffAuditRecord {
  readonly action: string;
  readonly operatorId: string;
  readonly objectType: string;
  readonly objectId: string | null;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly recordedAt: Date;
}

export interface HarnessOptions {
  readonly env?: Environment;
  readonly initialNow?: Date;
  readonly paidBookingEnabled?: boolean;
  readonly paymentProvider?: PaymentProvider;
  readonly aiProvider?: InterviewProvider;
  readonly corsOrigins?: readonly string[];
  readonly rateLimit?: RateLimitOptions;
  readonly fixedOtpCode?: string;
  readonly adminUserIds?: readonly string[];
  readonly operatorTokens?: readonly string[];
  readonly pushNotifier?: PushNotifier;
}

export interface ChemistryAuditRecord {
  readonly action: "feedback.chemistry_recorded";
  readonly dateId: string;
  readonly comfortTier: "high" | "neutral" | "low";
  readonly safetyClear: boolean;
  readonly bilateralComplete: boolean;
  readonly mutualChemistry: boolean;
  readonly recordedAt: Date;
}

export interface FullStackHarness {
  readonly api: RunningApi;
  readonly logs: ReturnType<typeof captureLogs>;
  readonly auth: AuthService;
  readonly sentSms: SentSms[];
  readonly dispatchedPushes: readonly DispatchedPushEnvelope[];
  readonly staffAudits: readonly StaffAuditRecord[];
  readonly chemistryAudits: readonly ChemistryAuditRecord[];
  readonly agentMemory: HarnessMemoryVault;
  readonly telemetry: InMemoryProductTelemetryRepository;
  readonly secret: string;
  readonly webhookSecret: string;
  readonly identitySecret: string;
  readonly paymentProvider: PaymentProvider;
  readonly sandboxPayment: SandboxPaymentProvider | null;
  readonly fetchImpl: typeof fetch;
  now(): Date;
  advanceTimeMs(ms: number): Date;
  setNow(next: Date): void;
  ensureUser(userId?: string): string;
  seedInvitedDate(input: {
    dateId?: string;
    userA: string;
    userB: string;
    startsAt?: Date;
    endsAt?: Date;
    expiresAt?: Date;
    region?: string;
    timeZone?: string;
    amountMinor?: number;
    currency?: string;
    venueName?: string;
    venueAddress?: string;
    venueCategory?: SafeVenueCategory;
    venueNeighborhood?: string | null;
    safetyBadge?: string;
    matchReasons?: readonly string[];
    chemistryArchetype?: ChemistryArchetype | null;
    icebreakerQuestion?: string | null;
    meetingPlan?: MeetingPlan | null;
    arranged?: boolean;
    latentVectorA?: LatentVector8D | null;
    latentVectorB?: LatentVector8D | null;
  }): StoredDate;
  getDate(dateId: string): StoredDate | undefined;
  getOrdersForDate(dateId: string): readonly StoredOrder[];
  getRefundsForDate(dateId: string): readonly StoredRefund[];
  endDateAndOpenFeedback(dateId: string): void;
  closeFeedbackWindow(dateId: string): void;
  expireDate(dateId: string): void;
  processPendingDeletions(): Promise<DeletionReceipt[]>;
  close(): Promise<void>;
}

function applyMachine(record: DateRecord, event: DateEvent, actor: Actor): DateRecord {
  const res = transition(record, event, actor);
  if (!res.ok) {
    throw new Error(`harness transition ${event.type} in ${record.state}: ${res.error.message}`);
  }
  return res.date;
}

const SCOPE_IDS = Object.keys(SCOPES) as ScopeId[];

export async function createFullStackHarness(
  options: HarnessOptions = {},
): Promise<FullStackHarness> {
  const env: Environment = options.env ?? "test";
  let currentNow = options.initialNow ?? new Date("2026-11-21T10:00:00Z");
  const secret = "harness-auth-secret-at-least-32-bytes-long-999";
  const webhookSecret = "harness-payment-webhook-secret-32b";
  const identitySecret = "harness-identity-webhook-secret-32b";

  const users = new Map<string, UserState>();
  const usersByPhoneHash = new Map<string, string>();
  const pendingCodes = new Map<string, PendingCode>();
  const phoneSendHistory = new Map<string, number[]>();
  const ipSendHistory = new Map<string, number[]>();
  const sessions: StoredSession[] = [];
  const sentSms: SentSms[] = [];

  const dates = new Map<string, StoredDate>();
  const orders: StoredOrder[] = [];
  const refunds: StoredRefund[] = [];
  const seenWebhookEvents = new Set<string>();
  const relationships = new Map<string, StoredRelationship>();
  const safetyReports: StoredSafetyReport[] = [];
  const staffAudits: StaffAuditRecord[] = [];
  const chemistryAudits: ChemistryAuditRecord[] = [];
  const agentMemory = createHarnessMemoryVault();
  const telemetry = inMemoryProductTelemetryRepository();
  const dispatchedPushes: DispatchedPushEnvelope[] = [];
  const blockedPairs = new Set<string>();
  const removedMedia: string[] = [];
  const rowLocks = new Map<string, Promise<void>>();

  async function withLock<T>(key: string, fn: () => T | Promise<T>): Promise<T> {
    const prev = rowLocks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = prev.then(() => gate);
    rowLocks.set(key, tail);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (rowLocks.get(key) === tail) {
        rowLocks.delete(key);
      }
    }
  }

  function ensureUser(userId: string = randomUUID()): string {
    if (!users.has(userId)) {
      const defaultConsents = new Map<ScopeId, { version: number; grantedAt: Date }>();
      defaultConsents.set("voice_processing", {
        version: SCOPES.voice_processing.version,
        grantedAt: currentNow,
      });
      defaultConsents.set("profile_matching", {
        version: SCOPES.profile_matching.version,
        grantedAt: currentNow,
      });
      users.set(userId, {
        id: userId,
        status: "active",
        pausedReason: null,
        matchHoldAt: null,
        createdAt: currentNow,
        consents: defaultConsents,
        attestations: [],
        draft: undefined,
        approved: undefined,
        nextVersion: 1,
        pushTokens: [],
        deckSettings: { excluded: [], included: [] },
        deletion: null,
        mediaAssetIds: [`asset-${userId.slice(0, 8)}`],
      });
    }
    return userId;
  }

  const authRepo: AuthRepository = {
    requestCode({ phoneHash, ipHash, codeHash, now, expiresAt, limits }) {
      const hourCutoff = now.getTime() - 3_600_000;
      const phoneRecent = (phoneSendHistory.get(phoneHash) ?? []).filter((t) => t > hourCutoff);
      const lastSent = phoneRecent[phoneRecent.length - 1];
      if (lastSent !== undefined && now.getTime() - lastSent < limits.resendAfterS * 1000) {
        const waitS = Math.max(
          1,
          Math.ceil((lastSent + limits.resendAfterS * 1000 - now.getTime()) / 1000),
        );
        return Promise.resolve({ ok: false, retryAfterS: waitS });
      }
      if (phoneRecent.length >= limits.perPhonePerHour) {
        return Promise.resolve({ ok: false, retryAfterS: 3600 });
      }
      const ipRecent = (ipSendHistory.get(ipHash) ?? []).filter((t) => t > hourCutoff);
      if (ipRecent.length >= limits.perIpPerHour) {
        return Promise.resolve({ ok: false, retryAfterS: 3600 });
      }
      phoneRecent.push(now.getTime());
      ipRecent.push(now.getTime());
      phoneSendHistory.set(phoneHash, phoneRecent);
      ipSendHistory.set(ipHash, ipRecent);
      pendingCodes.set(phoneHash, { codeHash, expiresAt, sentAt: now, attempts: 0 });
      return Promise.resolve({ ok: true });
    },

    verify({ phoneHash, codeHash, now, maxAttempts, tokens }) {
      const pending = pendingCodes.get(phoneHash);
      if (pending === undefined) return Promise.resolve({ ok: false, refusal: "no_code" });
      if (now.getTime() >= pending.expiresAt.getTime()) {
        pendingCodes.delete(phoneHash);
        return Promise.resolve({ ok: false, refusal: "expired" });
      }
      if (pending.attempts >= maxAttempts) {
        return Promise.resolve({ ok: false, refusal: "locked" });
      }
      if (pending.codeHash !== codeHash) {
        pending.attempts += 1;
        return Promise.resolve({
          ok: false,
          refusal: pending.attempts >= maxAttempts ? "locked" : "wrong_code",
        });
      }
      pendingCodes.delete(phoneHash);
      let userId = usersByPhoneHash.get(phoneHash);
      const created = userId === undefined;
      if (userId === undefined) {
        userId = ensureUser();
        usersByPhoneHash.set(phoneHash, userId);
      } else {
        const u = users.get(userId);
        if (u?.status === "deleted") {
          return Promise.resolve({ ok: false, refusal: "no_code" });
        }
      }
      sessions.push({
        familyId: randomUUID(),
        userId,
        accessHash: tokens.accessHash,
        accessExpiresAt: tokens.accessExpiresAt,
        refreshHash: tokens.refreshHash,
        refreshExpiresAt: tokens.refreshExpiresAt,
        revoked: false,
        refreshSpent: false,
      });
      return Promise.resolve({ ok: true, userId, created });
    },

    refresh({ refreshHash, now, tokens }) {
      const found = sessions.find((s) => s.refreshHash === refreshHash);
      if (found === undefined) return Promise.resolve({ ok: false, refusal: "unknown" });
      if (found.refreshSpent) {
        // Refresh-token reuse revokes the entire session family!
        for (const s of sessions) {
          if (s.familyId === found.familyId) s.revoked = true;
        }
        return Promise.resolve({ ok: false, refusal: "reused" });
      }
      if (found.revoked) return Promise.resolve({ ok: false, refusal: "revoked" });
      if (now.getTime() >= found.refreshExpiresAt.getTime()) {
        return Promise.resolve({ ok: false, refusal: "expired" });
      }
      const u = users.get(found.userId);
      if (u === undefined || u.status === "deleted" || u.status === "suspended") {
        return Promise.resolve({ ok: false, refusal: "revoked" });
      }
      found.refreshSpent = true;
      found.revoked = true;
      sessions.push({
        familyId: found.familyId,
        userId: found.userId,
        accessHash: tokens.accessHash,
        accessExpiresAt: tokens.accessExpiresAt,
        refreshHash: tokens.refreshHash,
        refreshExpiresAt: tokens.refreshExpiresAt,
        revoked: false,
        refreshSpent: false,
      });
      return Promise.resolve({ ok: true, userId: found.userId });
    },

    logout(accessHash) {
      for (const s of sessions) {
        if (s.accessHash === accessHash) s.revoked = true;
      }
      return Promise.resolve();
    },

    callerFor(accessHash, now) {
      const found = sessions.find(
        (s) =>
          s.accessHash === accessHash && !s.revoked && now.getTime() < s.accessExpiresAt.getTime(),
      );
      if (found === undefined) return Promise.resolve(null);
      const u = users.get(found.userId);
      if (u === undefined || u.status === "deleted") return Promise.resolve(null);
      return Promise.resolve(found.userId);
    },

    issueDirectSession({ userId: requestedUserId, phoneHash, tokens }) {
      let userId = requestedUserId;
      let created = false;
      if (userId !== undefined) {
        const existing = users.get(userId);
        if (existing !== undefined) {
          if (existing.status === "deleted" || existing.status === "suspended") {
            return Promise.resolve({ ok: false, refusal: "account_closed" });
          }
        } else {
          ensureUser(userId);
          created = true;
        }
      } else if (phoneHash !== undefined) {
        const linked = usersByPhoneHash.get(phoneHash);
        if (linked !== undefined) {
          const existing = users.get(linked);
          if (
            existing === undefined ||
            existing.status === "deleted" ||
            existing.status === "suspended"
          ) {
            return Promise.resolve({ ok: false, refusal: "account_closed" });
          }
          userId = linked;
        } else {
          userId = ensureUser();
          usersByPhoneHash.set(phoneHash, userId);
          created = true;
        }
      } else {
        userId = ensureUser();
        created = true;
      }

      if (phoneHash !== undefined && !usersByPhoneHash.has(phoneHash)) {
        usersByPhoneHash.set(phoneHash, userId);
      }
      sessions.push({
        familyId: randomUUID(),
        userId,
        accessHash: tokens.accessHash,
        accessExpiresAt: tokens.accessExpiresAt,
        refreshHash: tokens.refreshHash,
        refreshExpiresAt: tokens.refreshExpiresAt,
        revoked: false,
        refreshSpent: false,
      });
      return Promise.resolve({ ok: true, userId, created });
    },
  };

  const smsProvider: SmsProvider = {
    name: "harness-sms",
    sendCode(phoneE164, code) {
      sentSms.push({ phoneE164, code });
      return Promise.resolve();
    },
  };

  const fixedOtpCode = options.fixedOtpCode;
  const auth = createAuthService({
    repository: authRepo,
    sms: smsProvider,
    hasher: createHasher(secret),
    clock: () => currentNow,
    ...(fixedOtpCode === undefined ? {} : { codes: () => fixedOtpCode }),
  });

  const callers = sessionCallers(env, auth);

  const consentsRepo: ConsentAdminRepository = {
    listForUser(userId) {
      ensureUser(userId);
      const u = users.get(userId);
      const list: ConsentScopeStatus[] = SCOPE_IDS.map((scope) => {
        const spec = SCOPES[scope];
        const held = u?.consents.get(scope);
        const granted = held !== undefined && held.version >= spec.minimumVersion;
        return {
          scope,
          version: spec.version,
          minimumVersion: spec.minimumVersion,
          description: spec.description,
          granted,
          grantedAt: granted ? held.grantedAt : null,
        };
      });
      return Promise.resolve(list);
    },
    grant(userId, scope, now) {
      ensureUser(userId);
      const u = users.get(userId);
      const spec = SCOPES[scope];
      u?.consents.set(scope, { version: spec.version, grantedAt: now });
      return Promise.resolve({
        scope,
        version: spec.version,
        minimumVersion: spec.minimumVersion,
        description: spec.description,
        granted: true,
        grantedAt: now,
      });
    },
    revoke(userId, scope) {
      ensureUser(userId);
      const u = users.get(userId);
      const spec = SCOPES[scope];
      u?.consents.delete(scope);
      return Promise.resolve({
        scope,
        version: spec.version,
        minimumVersion: spec.minimumVersion,
        description: spec.description,
        granted: false,
        grantedAt: null,
      });
    },
  };

  const profileRepo: ProfileRepository = {
    approved(userId) {
      ensureUser(userId);
      return Promise.resolve(users.get(userId)?.approved);
    },
    draft(userId) {
      ensureUser(userId);
      return Promise.resolve(users.get(userId)?.draft);
    },
    openDraft(userId) {
      ensureUser(userId);
      const u = users.get(userId);
      if (u === undefined) throw new Error("missing user");
      if (u.draft !== undefined) return Promise.resolve(u.draft);
      const baseFacts: Facts = u.approved?.facts ?? NO_FACTS;
      const created: ProfileVersion = {
        id: `pv-${userId.slice(0, 8)}-${String(u.nextVersion)}`,
        userId,
        version: u.nextVersion,
        state: "draft",
        approvedAt: null,
        facts: baseFacts,
      };
      u.nextVersion += 1;
      u.draft = created;
      return Promise.resolve(created);
    },
    saveDraft(draftId, facts) {
      for (const u of users.values()) {
        if (u.draft?.id === draftId) {
          u.draft = { ...u.draft, facts };
          return Promise.resolve();
        }
      }
      return Promise.reject(new Error("draft not found"));
    },
    approve(draftId) {
      for (const u of users.values()) {
        if (u.draft?.id === draftId) {
          const missing = missingRequired(u.draft.facts);
          if (missing.length > 0) {
            return Promise.reject(new ProfileNotApprovable(missing));
          }
          const approved: ProfileVersion = {
            ...u.draft,
            state: "approved",
            approvedAt: currentNow,
          };
          u.approved = approved;
          u.draft = undefined;
          return Promise.resolve(approved);
        }
      }
      return Promise.reject(new Error("draft not found"));
    },
    withdraw(userId) {
      const u = users.get(userId);
      if (u?.approved === undefined) return Promise.resolve(false);
      u.approved = undefined;
      return Promise.resolve(true);
    },
  };

  const interviewSessions = new Map<
    string,
    {
      id: string;
      userId: string;
      mode: "voice" | "text";
      status: "active" | "completed";
      createdAt: Date;
      updatedAt: Date;
      turns: {
        id: string;
        role: "user" | "assistant";
        content: string;
        proposals: unknown[];
        createdAt: Date;
      }[];
    }
  >();

  const interviewRepo: InterviewRepository = {
    latestOrCreate(userId, mode) {
      for (const s of interviewSessions.values()) {
        if (s.userId === userId && s.status === "active") {
          return Promise.resolve(s);
        }
      }
      const id = randomUUID();
      const created = {
        id,
        userId,
        mode,
        status: "active" as const,
        createdAt: currentNow,
        updatedAt: currentNow,
        turns: [],
      };
      interviewSessions.set(id, created);
      return Promise.resolve(created);
    },
    turns(sessionId) {
      const s = interviewSessions.get(sessionId);
      return Promise.resolve(s === undefined ? [] : [...s.turns]);
    },
    appendTurn(sessionId, role, content, proposals = []) {
      const s = interviewSessions.get(sessionId);
      if (s === undefined) return Promise.reject(new Error("interview session missing"));
      const item = {
        id: `turn-${String(s.turns.length + 1)}`,
        role,
        content,
        proposals: [...proposals],
        createdAt: currentNow,
      };
      s.turns.push(item);
      s.updatedAt = currentNow;
      return Promise.resolve(item);
    },
    completeSession(sessionId, userId) {
      const s = interviewSessions.get(sessionId);
      if (s?.userId === userId) s.status = "completed";
      return Promise.resolve();
    },
  };

  const fakeIdentity = DEPLOYED.includes(env)
    ? null
    : createFakeIdentityProvider({ env, secret: identitySecret });
  const identityProvider =
    fakeIdentity ??
    createHttpIdentityProvider({
      name: "licensed-kyc",
      endpoint: "https://kyc.serendipity.test/v1",
      apiKey: "kyc-api-key",
      callbackSecret: identitySecret,
      fetchImpl: (_url, init) => {
        const body =
          typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
        const subject = typeof body["subject"] === "string" ? body["subject"] : "sub";
        return Promise.resolve(
          new Response(
            JSON.stringify({
              provider_ref: `kyc_ref_${subject.slice(0, 8)}_${randomUUID().slice(0, 8)}`,
              url: `https://kyc.serendipity.test/verify/${subject.slice(0, 8)}`,
              expires_at: new Date(currentNow.getTime() + 900_000).toISOString(),
            }),
            { status: 201 },
          ),
        );
      },
    });

  const identityService = createIdentityService({
    provider: identityProvider,
    store: {
      attestationsFor(userId) {
        ensureUser(userId);
        return Promise.resolve([...(users.get(userId)?.attestations ?? [])]);
      },
      record(userId, att) {
        ensureUser(userId);
        const u = users.get(userId);
        if (u === undefined) return Promise.resolve("unchanged");
        if (
          u.attestations.some(
            (e) => e.provider === att.provider && e.providerRef === att.providerRef,
          )
        ) {
          return Promise.resolve("unchanged");
        }
        u.attestations.push(att);
        return Promise.resolve("recorded");
      },
    },
    now: () => currentNow,
  });

  const sandboxPayment =
    options.paymentProvider !== undefined || DEPLOYED.includes(env)
      ? null
      : createSandboxPaymentProvider({ env, secret: webhookSecret });

  const paymentProvider: PaymentProvider =
    options.paymentProvider ??
    sandboxPayment ??
    createHttpPaymentProvider({
      name: "licensed-pay",
      endpoint: "https://pay.serendipity.test/v1",
      apiKey: "pay-api-key",
      webhookSecret,
      fetchImpl: (url) => {
        const href = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
        if (href.endsWith("/orders")) {
          const ordId = `ord_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
          return Promise.resolve(
            new Response(
              JSON.stringify({
                provider_order_id: ordId,
                state: "REQUIRES_ACTION",
                checkout_url: `https://pay.serendipity.test/checkout/${ordId}`,
              }),
              { status: 201 },
            ),
          );
        }
        if (href.endsWith("/refunds")) {
          const refId = `ref_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
          return Promise.resolve(
            new Response(
              JSON.stringify({
                provider_refund_id: refId,
                state: "SUCCEEDED",
                settled_at: currentNow.toISOString(),
              }),
              { status: 201 },
            ),
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify({ state: "REQUIRES_ACTION", paid_at: null }), {
            status: 200,
          }),
        );
      },
    });

  function resolveUserPersonalAura(userId: string): PersonalAuraId {
    const u = users.get(userId);
    const activeFacts = u?.approved?.facts ?? u?.draft?.facts;
    const storedMemories = agentMemory.peekMemories(userId);
    if ((activeFacts === undefined || activeFacts.size === 0) && storedMemories.length === 0) {
      return PRE_CONNECT_AURA;
    }
    const auraMem = storedMemories.find((m) => m.tier === "semantic" && m.axis === "personal_aura");
    const validAxes = new Set<string>(LATENT_AXES);
    const subtext: SubtextSignal[] = storedMemories
      .filter((m) => m.tier === "subtext" && validAxes.has(m.axis))
      .map((m) => ({
        axis: m.axis as LatentAxis,
        signalWeight: m.signalWeight,
        confidence: m.confidence,
      }));
    return resolvePersonalAura({
      facts: activeFacts ?? NO_FACTS,
      subtext,
      posterior: agentMemory.peekPosterior(userId),
      aestheticHint: auraMem?.summaryRedacted,
    });
  }

  function resolveDateCounterpartAura(d: StoredDate, viewerId: string): CuratedAuraId {
    const viewerAura = resolveUserPersonalAura(viewerId);
    const otherId = d.userA === viewerId ? d.userB : d.userA;
    const otherAura = resolveUserPersonalAura(otherId);
    if (isCuratedAuraId(otherAura)) return otherAura;
    return resolveCounterpartAuraFallback({
      dateId: d.id,
      viewerAura,
      chemistryArchetype: d.chemistryArchetype,
    });
  }

  function toInvitationRecord(d: StoredDate, userId: string): InvitationRecord | null {
    if (d.userA !== userId && d.userB !== userId) return null;
    const party: Party = d.userA === userId ? "A" : "B";
    const inv = party === "A" ? d.inviteA : d.inviteB;
    const zh = !(d.region.startsWith("US_") || d.region.startsWith("CA_"));
    const resolvedMeeting =
      d.meetingPlan === null
        ? undefined
        : (meetingFor(d.id, d.record.state, party, d.meetingPlan, zh) ?? null);
    return {
      ...(resolvedMeeting === undefined ? {} : { meeting: resolvedMeeting }),
      dateId: d.id,
      party,
      date: d.record,
      invite: { status: inv.status, expiresAt: inv.expiresAt, respondedAt: inv.respondedAt },
      startsAt: d.startsAt,
      endsAt: d.endsAt,
      venue: {
        name: d.venueName,
        address: d.venueAddress,
        category: d.venueCategory,
        neighborhood: d.venueNeighborhood,
        isPublicSpace: true,
        safetyBadge: d.safetyBadge,
      },
      matchReasons: d.matchReasons,
      safeHoursVerified: d.safeHoursVerified,
      chemistryArchetype: d.chemistryArchetype,
      icebreakerQuestion: d.icebreakerQuestion,
      counterpartAura: resolveDateCounterpartAura(d, userId),
    };
  }

  const invitationsRepo: InvitationRepository = {
    forUser(userId) {
      const afterReveal = new Set<DateState>([
        "REVEALED",
        "COMPLETED",
        "POST_DATE_FEEDBACK",
        "CLOSED",
      ]);
      const list: InvitationRecord[] = [];
      for (const d of dates.values()) {
        if (afterReveal.has(d.record.state)) continue;
        const rec = toInvitationRecord(d, userId);
        if (rec !== null) list.push(rec);
      }
      return Promise.resolve(list.reverse());
    },
    forUserDate(userId, dateId) {
      const d = dates.get(dateId);
      if (d === undefined) return Promise.resolve(null);
      return Promise.resolve(toInvitationRecord(d, userId));
    },
    answer(userId, dateId, ans, now) {
      return withLock(`date:${dateId}`, () => {
        const d = dates.get(dateId);
        if (d === undefined) return { kind: "not_found" as const };
        const rec = toInvitationRecord(d, userId);
        if (rec === null) return { kind: "not_found" as const };
        const decision = decideAnswer(rec, ans, now);
        if (!decision.ok) {
          return { kind: "refused" as const, refusal: decision.refusal, record: rec };
        }
        d.record = decision.date;
        const mine = rec.party === "A" ? d.inviteA : d.inviteB;
        const theirs = rec.party === "A" ? d.inviteB : d.inviteA;
        mine.status = decision.inviteStatus;
        if (decision.changed) mine.respondedAt = now;
        if (decision.withdrawOther && theirs.status === "pending") {
          theirs.status = "withdrawn";
        }
        const nextRec = toInvitationRecord(d, userId);
        if (nextRec === null) return { kind: "not_found" as const };
        return { kind: "answered" as const, changed: decision.changed, record: nextRec };
      });
    },
    open(dateId, expiresAt) {
      const d = dates.get(dateId);
      if (d === undefined) return Promise.resolve(false);
      const opened = openInvitations(d.record);
      if (opened === null) return Promise.resolve(false);
      d.record = opened;
      d.inviteA.expiresAt = expiresAt;
      d.inviteB.expiresAt = expiresAt;
      return Promise.resolve(true);
    },
    expireDue(now) {
      let count = 0;
      for (const d of dates.values()) {
        const exp = expireInvitations(d.record, d.inviteA.expiresAt, now);
        if (exp !== null) {
          d.record = exp;
          if (d.inviteA.status === "pending") d.inviteA.status = "expired";
          if (d.inviteB.status === "pending") d.inviteB.status = "expired";
          count += 1;
        }
      }
      return Promise.resolve(count);
    },
  };

  function toOrderSummary(o: StoredOrder): PaymentOrderSummary {
    return {
      id: o.id,
      dateId: o.dateId,
      amountMinor: o.amountMinor,
      currency: o.currency,
      state: o.state,
      provider: o.provider,
      providerOrderId: o.providerOrderId,
      paidAt: o.paidAt,
      createdAt: o.createdAt,
    };
  }

  function toRefundSummary(r: StoredRefund): RefundSummary {
    return {
      id: r.id,
      amountMinor: r.amountMinor,
      state: r.state,
      reason: r.reason,
      settledAt: r.settledAt,
    };
  }

  const paymentsRepo: PaymentRepository = {
    forUserDate(userId, dateId) {
      const d = dates.get(dateId);
      if (d === undefined || (d.userA !== userId && d.userB !== userId)) {
        return Promise.resolve(null);
      }
      const userOrders = orders.filter((o) => o.dateId === dateId && o.userId === userId);
      const latest = userOrders[userOrders.length - 1] ?? null;
      const latestRefund =
        latest === null ? null : (refunds.filter((r) => r.orderId === latest.id).pop() ?? null);
      return Promise.resolve({
        dateId,
        dateState: d.record.state,
        startsAt: d.startsAt,
        amountMinor: latest?.amountMinor ?? d.amountMinor,
        currency: latest?.currency ?? d.currency,
        cancelRule: cancellationRuleSummary(),
        order: latest === null ? null : toOrderSummary(latest),
        refund: latestRefund === null ? null : toRefundSummary(latestRefund),
      });
    },

    createOrder(userId, dateId, provider, now) {
      return withLock(`date:${dateId}`, async () => {
        const d = dates.get(dateId);
        if (d === undefined || (d.userA !== userId && d.userB !== userId)) {
          return { kind: "not_found" as const };
        }
        if (d.record.state === "BOTH_ACCEPTED") {
          d.record = applyMachine(
            d.record,
            { type: "PAYMENTS_OPENED" },
            { kind: "system", source: "booking" },
          );
        } else if (d.record.state !== "PAYMENT_PENDING") {
          return { kind: "wrong_state" as const, dateState: d.record.state };
        }

        const active = orders.find(
          (o) =>
            o.dateId === dateId &&
            o.userId === userId &&
            o.state !== "FAILED" &&
            o.state !== "EXPIRED",
        );
        if (active !== undefined) {
          return {
            kind: "created" as const,
            order: toOrderSummary(active),
            checkoutUrl: active.checkoutUrl,
          };
        }

        const attemptVersion =
          orders.filter((o) => o.dateId === dateId && o.userId === userId).length + 1;
        const key = idempotencyKey(dateId, userId, "create_order", attemptVersion);
        const created = await provider.createOrder({
          dateId,
          userId,
          amountMinor: d.amountMinor,
          currency: d.currency,
          idempotencyKey: key,
          description: d.venueName,
        });
        const stored: StoredOrder = {
          id: randomUUID(),
          dateId,
          userId,
          amountMinor: d.amountMinor,
          currency: d.currency,
          state: created.state,
          provider: provider.name,
          providerOrderId: created.providerOrderId,
          checkoutUrl: created.checkoutUrl,
          paidAt: created.state === "PAID" ? now : null,
          createdAt: now,
        };
        orders.push(stored);
        if (created.state === "PAID") {
          const party: Party = d.userA === userId ? "A" : "B";
          d.record = applyMachine(
            d.record,
            { type: "PARTY_PAID", party },
            { kind: "system", source: "payments" },
          );
          if (d.record.state === "BOTH_PAID") {
            d.record = applyMachine(
              d.record,
              { type: "VENUE_CONFIRMED" },
              { kind: "staff", role: "ops" },
            );
            d.record = applyMachine(
              d.record,
              { type: "BOOKING_CONFIRMED" },
              { kind: "system", source: "booking" },
            );
          }
        }
        return {
          kind: "created" as const,
          order: toOrderSummary(stored),
          checkoutUrl: created.checkoutUrl,
        };
      });
    },

    confirmFreeBooking(userId, dateId) {
      return withLock(`date:${dateId}`, () => {
        const d = dates.get(dateId);
        if (d === undefined || (d.userA !== userId && d.userB !== userId)) {
          return { kind: "not_found" as const };
        }
        if (d.record.state === "BOTH_ACCEPTED") {
          d.record = applyMachine(
            d.record,
            { type: "PAYMENTS_OPENED" },
            { kind: "system", source: "booking" },
          );
        }
        if (d.record.state === "CONFIRMED") {
          return { kind: "confirmed" as const, dateState: d.record.state };
        }
        if (d.record.state !== "PAYMENT_PENDING") {
          return { kind: "wrong_state" as const, dateState: d.record.state };
        }
        const party: Party = d.userA === userId ? "A" : "B";
        d.record = applyMachine(
          d.record,
          { type: "PARTY_PAID", party },
          { kind: "system", source: "payments" },
        );
        if (d.record.state === "BOTH_PAID") {
          d.record = applyMachine(
            d.record,
            { type: "VENUE_CONFIRMED" },
            { kind: "staff", role: "ops" },
          );
          d.record = applyMachine(
            d.record,
            { type: "BOOKING_CONFIRMED" },
            { kind: "system", source: "booking" },
          );
        }
        return { kind: "confirmed" as const, dateState: d.record.state };
      });
    },

    recordWebhookAndSettle(providerName, event, _sigValid, now) {
      const dedupeKey = `${providerName}:${event.eventId}`;
      if (seenWebhookEvents.has(dedupeKey)) {
        return Promise.resolve({ kind: "duplicate" });
      }
      seenWebhookEvents.add(dedupeKey);

      const order = orders.find(
        (o) => o.provider === providerName && o.providerOrderId === event.providerOrderId,
      );
      if (order === undefined) return Promise.resolve({ kind: "not_found" });

      return withLock(`date:${order.dateId}`, () => {
        const d = dates.get(order.dateId);
        if (d === undefined) return { kind: "not_found" as const };

        if (event.eventType === "payment.succeeded") {
          if (
            (event.amountMinor !== null && event.amountMinor !== order.amountMinor) ||
            (event.currency !== null && event.currency !== order.currency)
          ) {
            return { kind: "mismatch" as const };
          }
          if (order.state === "PAYMENT_CREATED" || order.state === "REQUIRES_ACTION") {
            PAYMENT_LIFECYCLE.assertCan(order.state, "PAID");
            order.state = "PAID";
            order.paidAt = now;
            const party: Party = d.userA === order.userId ? "A" : "B";
            d.record = applyMachine(
              d.record,
              { type: "PARTY_PAID", party },
              { kind: "system", source: "payments" },
            );
            if (d.record.state === "BOTH_PAID") {
              d.record = applyMachine(
                d.record,
                { type: "VENUE_CONFIRMED" },
                { kind: "staff", role: "ops" },
              );
              d.record = applyMachine(
                d.record,
                { type: "BOOKING_CONFIRMED" },
                { kind: "system", source: "booking" },
              );
            }
          }
        } else if (event.eventType === "payment.failed") {
          if (order.state === "PAYMENT_CREATED" || order.state === "REQUIRES_ACTION") {
            PAYMENT_LIFECYCLE.assertCan(order.state, "FAILED");
            order.state = "FAILED";
          }
        } else if (event.eventType === "payment.expired") {
          if (order.state === "PAYMENT_CREATED" || order.state === "REQUIRES_ACTION") {
            PAYMENT_LIFECYCLE.assertCan(order.state, "EXPIRED");
            order.state = "EXPIRED";
          }
        } else if (event.eventType === "refund.succeeded") {
          const ref = refunds.find((r) => r.orderId === order.id && r.state !== "SUCCEEDED");
          if (ref !== undefined && REFUND_LIFECYCLE.can(ref.state, "SUCCEEDED")) {
            ref.state = "SUCCEEDED";
            ref.settledAt = now;
            const nextState: PaymentState =
              ref.amountMinor >= order.amountMinor ? "REFUNDED" : "PARTIALLY_REFUNDED";
            if (PAYMENT_LIFECYCLE.can(order.state, nextState)) order.state = nextState;
            const dateOrderIds = new Set(orders.filter((o) => o.dateId === d.id).map((o) => o.id));
            const pendingForDate = refunds.some(
              (r) => dateOrderIds.has(r.orderId) && r.state !== "SUCCEEDED",
            );
            if (
              !pendingForDate &&
              (d.record.state === "CANCELLED_REFUND_PENDING" || d.record.state === "PARTIAL_REFUND")
            ) {
              d.record = applyMachine(
                d.record,
                { type: "REFUND_SETTLED" },
                { kind: "system", source: "payments" },
              );
            }
          }
        } else if (event.eventType === "dispute.opened") {
          if (PAYMENT_LIFECYCLE.can(order.state, "DISPUTED")) {
            order.state = "DISPUTED";
            if (d.record.state !== "DISPUTED") {
              d.record = applyMachine(
                d.record,
                { type: "DISPUTE_OPENED" },
                { kind: "system", source: "payments" },
              );
            }
          }
        }

        return {
          kind: "processed" as const,
          dateState: d.record.state,
          orderState: order.state,
        };
      });
    },

    cancelAndRefund(userId, dateId, reason, provider, now) {
      return withLock(`date:${dateId}`, async () => {
        const d = dates.get(dateId);
        if (d === undefined || (d.userA !== userId && d.userB !== userId)) {
          return { kind: "not_found" as const };
        }
        const party: Party = d.userA === userId ? "A" : "B";
        const cancelRes = transition(d.record, { type: "CANCEL" }, { kind: "user", party });
        if (!cancelRes.ok) {
          return { kind: "wrong_state" as const, dateState: d.record.state };
        }
        d.record = cancelRes.date;

        const paidOrders = orders.filter((o) => o.dateId === dateId && o.state === "PAID");
        let callerRefundMinor = 0;
        let callerPercentage: 0 | 50 | 100 = 0;
        let callerTier: RefundTier | null = null;
        let allSettled = true;

        for (const ord of paidOrders) {
          const decision = decideRefundPolicy({
            amountMinor: ord.amountMinor,
            startsAt: d.startsAt,
            cancelledAt: now,
            reason,
          });
          if (ord.userId === userId) {
            callerRefundMinor = decision.refundMinor;
            callerPercentage = decision.percentage;
            callerTier = decision.tier;
          }
          if (decision.refundMinor > 0 && ord.providerOrderId !== null) {
            const key = idempotencyKey(dateId, ord.userId, `refund_${reason}`, 1);
            const res = await provider.requestRefund({
              providerOrderId: ord.providerOrderId,
              amountMinor: decision.refundMinor,
              currency: ord.currency,
              idempotencyKey: key,
              reason,
            });
            REFUND_LIFECYCLE.assertCan("REQUESTED", res.state);
            refunds.push({
              id: randomUUID(),
              orderId: ord.id,
              amountMinor: decision.refundMinor,
              state: res.state,
              reason,
              providerRefundId: res.providerRefundId,
              settledAt: res.settledAt,
            });
            const targetState: PaymentState =
              res.state === "SUCCEEDED"
                ? decision.refundMinor >= ord.amountMinor
                  ? "REFUNDED"
                  : "PARTIALLY_REFUNDED"
                : "REFUND_REQUESTED";
            PAYMENT_LIFECYCLE.assertCan(ord.state, targetState);
            ord.state = targetState;
            if (res.state !== "SUCCEEDED") allSettled = false;
          }
        }

        if (
          allSettled &&
          (d.record.state === "CANCELLED_REFUND_PENDING" || d.record.state === "PARTIAL_REFUND")
        ) {
          d.record = applyMachine(
            d.record,
            { type: "REFUND_SETTLED" },
            { kind: "system", source: "payments" },
          );
        }

        return {
          kind: "cancelled" as const,
          dateState: d.record.state,
          refundMinor: callerRefundMinor,
          percentage: callerPercentage,
          tier: callerTier,
        };
      });
    },

    expireDueOrders(cutoff) {
      let count = 0;
      for (const o of orders) {
        if (
          (o.state === "PAYMENT_CREATED" || o.state === "REQUIRES_ACTION") &&
          o.createdAt.getTime() <= cutoff.getTime()
        ) {
          o.state = "EXPIRED";
          count += 1;
        }
      }
      return Promise.resolve(count);
    },
  };

  function toPassView(d: StoredDate, userId: string, checkinSecret: string) {
    const party: Party = d.userA === userId ? "A" : "B";
    const revealed =
      d.record.state === "REVEALED" ||
      d.record.state === "COMPLETED" ||
      d.record.state === "POST_DATE_FEEDBACK" ||
      d.record.state === "CLOSED";
    return {
      dateId: d.id,
      dateState: d.record.state,
      myCheckedIn: d.record.checkedIn[party],
      bothCheckedIn: d.record.checkedIn.A && d.record.checkedIn.B,
      revealed,
      checkinCode: deriveCheckinCode(d.id, userId, checkinSecret),
      startsAt: d.startsAt,
      venueName: d.venueName,
      venueAddress: d.venueAddress,
    };
  }

  const checkinsRepo: CheckinRepository = {
    passForUserDate(userId, dateId, checkinSecret) {
      const d = dates.get(dateId);
      if (d === undefined || (d.userA !== userId && d.userB !== userId)) {
        return Promise.resolve(null);
      }
      return Promise.resolve(toPassView(d, userId, checkinSecret));
    },
    checkIn(userId, dateId, _method, checkinSecret): Promise<CheckinOutcome> {
      return withLock(`date:${dateId}`, () => {
        const d = dates.get(dateId);
        if (d === undefined || (d.userA !== userId && d.userB !== userId)) {
          return { kind: "not_found" as const };
        }
        if (
          d.record.state === "REVEALED" ||
          d.record.state === "COMPLETED" ||
          d.record.state === "POST_DATE_FEEDBACK"
        ) {
          return {
            kind: "checked_in" as const,
            pass: toPassView(d, userId, checkinSecret),
          };
        }
        if (d.record.state !== "CONFIRMED" && d.record.state !== "CHECKIN_PARTIAL") {
          return { kind: "wrong_state" as const, dateState: d.record.state };
        }
        const party: Party = d.userA === userId ? "A" : "B";
        d.record = applyMachine(
          d.record,
          { type: "PARTY_CHECKED_IN", party },
          { kind: "merchant" },
        );
        if (d.record.state === "BOTH_CHECKED_IN") {
          d.record = applyMachine(d.record, { type: "REVEAL" }, { kind: "merchant" });
        }
        return {
          kind: "checked_in" as const,
          pass: toPassView(d, userId, checkinSecret),
        };
      });
    },
    advanceEndedDates(now) {
      let count = 0;
      for (const d of dates.values()) {
        if (
          (d.record.state === "REVEALED" || d.record.state === "COMPLETED") &&
          d.endsAt.getTime() <= now.getTime()
        ) {
          if (d.record.state === "REVEALED") {
            d.record = applyMachine(
              d.record,
              { type: "DATE_ENDED" },
              { kind: "staff", role: "ops" },
            );
          }
          if (d.record.state === "COMPLETED") {
            d.record = applyMachine(
              d.record,
              { type: "FEEDBACK_OPENED" },
              { kind: "system", source: "scheduler" },
            );
          }
          count += 1;
        }
      }
      return Promise.resolve(count);
    },
  };

  const feedbackRepo: FeedbackRepository = {
    view(userId, dateId, now) {
      const d = dates.get(dateId);
      if (d === undefined || (d.userA !== userId && d.userB !== userId)) {
        return Promise.resolve(null);
      }
      const peerId = d.userA === userId ? d.userB : d.userA;
      return Promise.resolve(
        feedbackView(
          {
            dateStatus: d.record.state,
            dateEndedAt: d.endsAt,
            mine: d.feedback.get(userId) ?? null,
            theirs: d.feedback.get(peerId) ?? null,
          },
          now,
        ),
      );
    },
    async submit(userId, dateId, answer, now) {
      const d = dates.get(dateId);
      if (d === undefined || (d.userA !== userId && d.userB !== userId)) {
        return { kind: "not_found" as const };
      }
      const peerId = d.userA === userId ? d.userB : d.userA;
      const state = {
        dateStatus: d.record.state,
        dateEndedAt: d.endsAt,
        mine: d.feedback.get(userId) ?? null,
        theirs: d.feedback.get(peerId) ?? null,
      };
      const refusal = submitRefusal(state, now);
      if (refusal !== null) {
        return Promise.resolve({ kind: "refused", refusal });
      }
      d.feedback.set(userId, answer);
      if (!answer.feltSafe) {
        blockedPairs.add([d.userA, d.userB].sort().join(":"));
        const peer = users.get(peerId);
        if (peer?.matchHoldAt === null) {
          peer.matchHoldAt = now;
        }
        safetyReports.push({
          id: randomUUID(),
          dateId,
          reporterId: userId,
          subjectId: peerId,
          category: "felt_unsafe",
          details: null,
          createdAt: now,
          state: "open",
          decision: null,
          decidedAt: null,
          decidedBy: null,
          underReview: false,
        });
      }
      const peerAnswer = d.feedback.get(peerId) ?? null;
      const mutual = isMutual(answer, peerAnswer);
      chemistryAudits.push({
        action: "feedback.chemistry_recorded",
        dateId,
        comfortTier: answer.comfort >= 4 ? "high" : answer.comfort === 3 ? "neutral" : "low",
        safetyClear: answer.feltSafe,
        bilateralComplete: peerAnswer !== null,
        mutualChemistry: mutual,
        recordedAt: now,
      });
      // Precision-weighted Kalman posterior update toward/away from the counterpart's
      // internal latent vector (mirrors pgFeedbackRepository + pgAgentMemoryRepository).
      const counterpartLatent = d.userA === userId ? d.latentVectors.B : d.latentVectors.A;
      if (counterpartLatent !== null) {
        await agentMemory.recordObservation({
          userId,
          observation: {
            kind: "post_date_feedback",
            counterpartLatent,
            feltSafe: answer.feltSafe,
            comfort: answer.comfort,
            wantsToContinue: answer.wantsToContinue,
            energyAfter: answer.energyAfter,
            feltUnexpectedSpark: answer.feltUnexpectedSpark,
          },
          facts: users.get(userId)?.approved?.facts ?? {},
          sourceRef: dateId,
          now,
        });
      }
      if (mutual) {
        const existingRel = [...relationships.values()].find((r) => r.dateId === dateId);
        if (existingRel === undefined) {
          const relId = randomUUID();
          relationships.set(relId, {
            id: relId,
            dateId,
            userA: d.userA,
            userB: d.userB,
            createdAt: now,
            mutual: true,
            left: false,
            blocked: false,
            messages: [],
            contacts: new Map(),
            flips: [],
          });
        }
      }
      const view = feedbackView(
        {
          dateStatus: d.record.state,
          dateEndedAt: d.endsAt,
          mine: answer,
          theirs: peerAnswer,
        },
        now,
      );
      return Promise.resolve({ kind: "answered", view });
    },
  };

  function chatStateFor(rel: StoredRelationship, senderId: string) {
    const peerId = rel.userA === senderId ? rel.userB : rel.userA;
    const sender = users.get(senderId);
    const peer = users.get(peerId);
    return {
      mutualOptIn: rel.mutual,
      left: rel.left,
      blocked: rel.blocked,
      senderStatus: sender?.status ?? "deleted",
      peerStatus: peer?.status ?? "deleted",
      senderConsent: sender?.consents.has("relationship_chat") === true,
    };
  }

  function isRelationshipOpen(rel: StoredRelationship, viewerId: string): boolean {
    const refusal = chatRefusal(chatStateFor(rel, viewerId));
    return refusal === null || refusal === "no_consent";
  }

  const relationshipsRepo: RelationshipRepository = {
    forUser(userId) {
      const list = [...relationships.values()]
        .filter((r) => (r.userA === userId || r.userB === userId) && r.mutual)
        .map((r) => {
          const refusal = chatRefusal(chatStateFor(r, userId));
          const open = refusal === null || refusal === "no_consent";
          return {
            id: r.id,
            chat: open ? ("open" as const) : ("closed" as const),
            canSend: refusal === null,
          };
        });
      return Promise.resolve(list);
    },
    messages(userId, relationshipId, after) {
      const rel = relationships.get(relationshipId);
      if (rel === undefined || (rel.userA !== userId && rel.userB !== userId)) {
        return Promise.resolve(null);
      }
      const filtered = rel.messages
        .filter((m) => after === null || m.sentAt.getTime() > after.getTime())
        .map((m) => ({
          id: m.id,
          mine: m.senderId === userId,
          body: m.body,
          sentAt: m.sentAt,
        }));
      return Promise.resolve(filtered);
    },
    send(userId, relationshipId, body, now) {
      const rel = relationships.get(relationshipId);
      if (rel === undefined || (rel.userA !== userId && rel.userB !== userId)) {
        return Promise.resolve({ kind: "not_found" });
      }
      const refusal = chatRefusal(chatStateFor(rel, userId));
      if (refusal !== null) return Promise.resolve({ kind: "refused", refusal });
      const msg = { id: randomUUID(), senderId: userId, body, sentAt: now };
      rel.messages.push(msg);
      return Promise.resolve({
        kind: "sent",
        message: { id: msg.id, mine: true, body: msg.body, sentAt: msg.sentAt },
      });
    },
    contact(userId, relationshipId) {
      const rel = relationships.get(relationshipId);
      if (rel === undefined || (rel.userA !== userId && rel.userB !== userId)) {
        return Promise.resolve(null);
      }
      const peerId = rel.userA === userId ? rel.userB : rel.userA;
      const open = isRelationshipOpen(rel, userId);
      return Promise.resolve(
        contactView(open, rel.contacts.get(userId) ?? null, rel.contacts.get(peerId) ?? null),
      );
    },
    offerContact(userId, relationshipId, card) {
      return withLock(`rel:${relationshipId}`, () => {
        const rel = relationships.get(relationshipId);
        if (rel === undefined || (rel.userA !== userId && rel.userB !== userId)) {
          return null;
        }
        if (!isRelationshipOpen(rel, userId)) return "closed" as const;
        const peerId = rel.userA === userId ? rel.userB : rel.userA;
        const mine = rel.contacts.get(userId) ?? null;
        const theirs = rel.contacts.get(peerId) ?? null;
        if (mine !== null && theirs !== null) return "swapped" as const;
        rel.contacts.set(userId, card);
        return contactView(true, card, theirs);
      });
    },
    withdrawContact(userId, relationshipId) {
      return withLock(`rel:${relationshipId}`, () => {
        const rel = relationships.get(relationshipId);
        if (rel === undefined || (rel.userA !== userId && rel.userB !== userId)) {
          return null;
        }
        const peerId = rel.userA === userId ? rel.userB : rel.userA;
        const mine = rel.contacts.get(userId) ?? null;
        const theirs = rel.contacts.get(peerId) ?? null;
        if (mine !== null && theirs !== null) return "swapped" as const;
        if (mayWithdraw(mine, theirs)) rel.contacts.delete(userId);
        return contactView(isRelationshipOpen(rel, userId), null, theirs);
      });
    },
    close(userId, relationshipId, how) {
      const rel = relationships.get(relationshipId);
      if (rel === undefined || (rel.userA !== userId && rel.userB !== userId)) {
        return Promise.resolve(false);
      }
      if (how === "leave") rel.left = true;
      else {
        rel.blocked = true;
        blockedPairs.add([rel.userA, rel.userB].sort().join(":"));
      }
      return Promise.resolve(true);
    },
  };

  function userDeck(ownerId: string): Card[] {
    const owner = users.get(ownerId);
    if (owner?.approved === undefined) return [];
    const factValues = new Map<string, unknown>();
    for (const [k, f] of owner.approved.facts.entries()) {
      factValues.set(k, f.value);
    }
    return deckOf(factValues, {
      excluded: owner.deckSettings.excluded,
      included: owner.deckSettings.included,
      dietaryConsent: owner.consents.has("dietary_restrictions"),
    });
  }

  const revealRepo: RevealRepository = {
    view(viewerId, relationshipId, now) {
      const rel = relationships.get(relationshipId);
      if (rel === undefined || (rel.userA !== viewerId && rel.userB !== viewerId)) {
        return Promise.resolve(null);
      }
      const peerId = rel.userA === viewerId ? rel.userB : rel.userA;
      const open = isRelationshipOpen(rel, viewerId);
      const bothConsent =
        users.get(viewerId)?.consents.has("relationship_reveal") === true &&
        users.get(peerId)?.consents.has("relationship_reveal") === true;
      const peerCards = userDeck(peerId);
      const myCards = userDeck(viewerId);
      const myFlips = rel.flips.filter((f) => f.viewerId === viewerId);
      const theirFlips = rel.flips.filter((f) => f.viewerId === peerId);
      const seen = stillShown(
        peerCards,
        myFlips.map((f) => f.card),
      );
      const down = faceDown(
        peerCards,
        myFlips.map((f) => f.card),
      );
      const dayStart = startOfDay(now).getTime();
      const flippedToday = myFlips.filter((f) => f.flippedAt.getTime() >= dayStart).length;
      const totalRemaining = down.reduce((acc, p) => acc + p.remaining, 0);
      const refusal = flipRefusal({
        open,
        bothConsent,
        flippedToday,
        mine: myFlips.length,
        theirs: theirFlips.length,
        myDeckSize: myCards.length,
        remainingInCategory: totalRemaining,
      });
      return Promise.resolve({
        status: !open ? "closed" : !bothConsent ? "no_consent" : "open",
        faceDown: bothConsent && open ? down : [],
        seen: bothConsent && open ? seen : [],
        refusal,
      });
    },
    flip(viewerId, relationshipId, category, now, pick = () => 0) {
      const rel = relationships.get(relationshipId);
      if (rel === undefined || (rel.userA !== viewerId && rel.userB !== viewerId)) {
        return Promise.resolve({ kind: "not_found" });
      }
      const peerId = rel.userA === viewerId ? rel.userB : rel.userA;
      const open = isRelationshipOpen(rel, viewerId);
      const bothConsent =
        users.get(viewerId)?.consents.has("relationship_reveal") === true &&
        users.get(peerId)?.consents.has("relationship_reveal") === true;
      const peerCards = userDeck(peerId);
      const myCards = userDeck(viewerId);
      const myFlips = rel.flips.filter((f) => f.viewerId === viewerId);
      const theirFlips = rel.flips.filter((f) => f.viewerId === peerId);
      const shownSet = new Set(myFlips.map((f) => `${f.card.category}\u0000${f.card.item}`));
      const available = peerCards.filter(
        (c) => c.category === category && !shownSet.has(`${c.category}\u0000${c.item}`),
      );
      const dayStart = startOfDay(now).getTime();
      const flippedToday = myFlips.filter((f) => f.flippedAt.getTime() >= dayStart).length;
      const refusal = flipRefusal({
        open,
        bothConsent,
        flippedToday,
        mine: myFlips.length,
        theirs: theirFlips.length,
        myDeckSize: myCards.length,
        remainingInCategory: available.length,
      });
      if (refusal !== null) return Promise.resolve({ kind: "refused", refusal });
      const chosen = available[pick(available.length) % available.length];
      if (chosen === undefined) {
        return Promise.resolve({ kind: "refused", refusal: "category_empty" });
      }
      rel.flips.push({ viewerId, card: chosen, flippedAt: now });
      return Promise.resolve({ kind: "flipped", card: chosen });
    },
    settings(userId) {
      ensureUser(userId);
      const u = users.get(userId);
      return Promise.resolve({
        excluded: [...(u?.deckSettings.excluded ?? [])],
        included: [...(u?.deckSettings.included ?? [])],
      });
    },
    setSettings(userId, next) {
      ensureUser(userId);
      const u = users.get(userId);
      if (u !== undefined) {
        u.deckSettings = { excluded: [...next.excluded], included: [...next.included] };
      }
      return Promise.resolve();
    },
  };

  const safetyRepo: SafetyRepository = {
    report(reporterId, dateId, category, details, now) {
      const d = dates.get(dateId);
      if (d === undefined || (d.userA !== reporterId && d.userB !== reporterId)) {
        return Promise.resolve({ kind: "not_found" });
      }
      const subjectId = d.userA === reporterId ? d.userB : d.userA;
      blockedPairs.add([d.userA, d.userB].sort().join(":"));
      const risk = riskOf(category);
      const id = randomUUID();
      safetyReports.push({
        id,
        dateId,
        reporterId,
        subjectId,
        category,
        details,
        createdAt: now,
        state: "open",
        decision: null,
        decidedAt: null,
        decidedBy: null,
        underReview: false,
      });
      if (risk === "high") {
        const holdRes = transition(
          d.record,
          { type: "SAFETY_HOLD_PLACED" },
          { kind: "system", source: "risk" },
        );
        if (holdRes.ok && holdRes.changed) {
          d.record = holdRes.date;
        } else if (d.record.state === "INVITED" || d.record.state === "BOTH_ACCEPTED") {
          const cancelRes = transition(
            d.record,
            { type: "CANCEL" },
            { kind: "system", source: "risk" },
          );
          if (cancelRes.ok && cancelRes.changed) {
            d.record = cancelRes.date;
            if (d.inviteA.status === "pending") d.inviteA.status = "withdrawn";
            if (d.inviteB.status === "pending") d.inviteB.status = "withdrawn";
          }
        }
        const subject = users.get(subjectId);
        if (subject?.matchHoldAt === null) {
          subject.matchHoldAt = now;
        }
        for (const r of relationships.values()) {
          if (
            (r.userA === reporterId && r.userB === subjectId) ||
            (r.userA === subjectId && r.userB === reporterId)
          ) {
            r.blocked = true;
          }
        }
      }
      return Promise.resolve({ kind: "received", id, risk });
    },
    ownReports(reporterId): Promise<OwnReport[]> {
      return Promise.resolve(
        safetyReports
          .filter((r) => r.reporterId === reporterId)
          .map((r) => ({
            id: r.id,
            category: r.category,
            createdAt: r.createdAt,
            status: reporterView(r.state),
          })),
      );
    },
    queue(limit) {
      return Promise.resolve(
        safetyReports
          .filter((r) => r.state === "open")
          .slice(0, limit)
          .map((r) => ({
            id: r.id,
            subjectId: r.subjectId,
            reporterId: r.reporterId,
            category: r.category,
            risk: riskOf(r.category),
            details: r.details,
            createdAt: r.createdAt,
          })),
      );
    },
    decide(reportId, _staffId, decision) {
      return withLock(`report:${reportId}`, () => {
        const found = safetyReports.find((r) => r.id === reportId);
        if (found?.state !== "open") return false;
        const effect = effectOf(decision);
        found.state = effect.report;
        if (effect.suspend) {
          const subject = users.get(found.subjectId);
          if (subject !== undefined) subject.status = "suspended";
        }
        return true;
      });
    },
    recordAppeal() {
      return Promise.resolve(randomUUID());
    },
    decideAppeal() {
      return Promise.resolve(true);
    },
  };

  const accountRepo: AccountRepository = {
    pause(userId, reason) {
      const u = users.get(userId);
      if (u === undefined) return Promise.resolve({ kind: "not_found" });
      const refusal = pauseRefusal(u.status, u.deletion !== null);
      if (refusal !== null) return Promise.resolve({ kind: "refused", refusal });
      u.status = "paused";
      u.pausedReason = reason;
      return Promise.resolve({ kind: "paused", reason });
    },
    resumeStatus(userId, now) {
      const u = users.get(userId);
      if (u === undefined || u.status === "deleted") return Promise.resolve(null);
      const check = resumeCheck(
        {
          status: u.status,
          deletionRequested: u.deletion !== null,
          matchingConsent: u.consents.has("profile_matching"),
          profileApprovedAt: u.approved?.approvedAt ?? null,
          confirmed: false,
        },
        now,
      );
      const keyPrefs: Record<string, unknown> | null =
        u.approved === undefined
          ? null
          : Object.fromEntries([...u.approved.facts.entries()].map(([k, f]) => [k, f.value]));
      return Promise.resolve({
        status: u.status,
        pausedReason: u.pausedReason,
        needs: check.kind === "needs" ? check.needs : [],
        keyPreferences: keyPrefs,
      });
    },
    resume(userId, confirmed, now) {
      const u = users.get(userId);
      if (u === undefined || u.status === "deleted") return Promise.resolve({ kind: "not_found" });
      const check = resumeCheck(
        {
          status: u.status,
          deletionRequested: u.deletion !== null,
          matchingConsent: u.consents.has("profile_matching"),
          profileApprovedAt: u.approved?.approvedAt ?? null,
          confirmed,
        },
        now,
      );
      if (check.kind === "not_paused") return Promise.resolve({ kind: "not_paused" });
      if (check.kind === "needs") return Promise.resolve({ kind: "needs", needs: check.needs });
      u.status = "active";
      u.pausedReason = null;
      return Promise.resolve({ kind: "resumed" });
    },
  };

  const privacyRepo: PrivacyRepository = {
    exportForUser(userId): Promise<PersonalExport | null> {
      const u = users.get(userId);
      if (u === undefined || u.status === "deleted") return Promise.resolve(null);
      const myInvites = [...dates.values()]
        .filter((d) => d.userA === userId || d.userB === userId)
        .map((d) => ({
          dateId: d.id,
          status: (d.userA === userId ? d.inviteA : d.inviteB).status,
          venueName: d.venueName,
        }));
      const myFeedback = [...dates.values()].flatMap((d) => {
        const ans = d.feedback.get(userId);
        return ans === undefined ? [] : [{ dateId: d.id, ...ans }];
      });
      const mySentMessages = [...relationships.values()].flatMap((r) =>
        r.messages
          .filter((m) => m.senderId === userId)
          .map((m) => ({ id: m.id, relationshipId: r.id, body: m.body })),
      );
      const myContactOffers = [...relationships.values()].flatMap((r) => {
        const card = r.contacts.get(userId);
        return card === undefined ? [] : [{ relationshipId: r.id, ...card }];
      });
      const myReports = safetyReports
        .filter((r) => r.reporterId === userId)
        .map((r) => ({ id: r.id, category: r.category, status: reporterView(r.state) }));

      return Promise.resolve({
        schemaVersion: 1,
        account: { id: u.id, status: u.status, createdAt: u.createdAt },
        identity: u.attestations.map((a) => ({
          provider: a.provider,
          ageVerified: a.ageVerified,
          realPersonVerified: a.realPersonVerified,
        })),
        consent: [...u.consents.entries()].map(([scope, c]) => ({
          scope,
          version: c.version,
          grantedAt: c.grantedAt,
        })),
        profiles:
          u.approved === undefined ? [] : [{ id: u.approved.id, version: u.approved.version }],
        profileFacts:
          u.approved === undefined
            ? []
            : [...u.approved.facts.values()].map((f) => ({ key: f.key, value: f.value })),
        matchPolicies: [],
        photos: [],
        visualFeatures: [],
        invitations: myInvites,
        feedback: myFeedback,
        deckSettings: [{ ...u.deckSettings }],
        contactOffers: myContactOffers,
        reportsFiled: myReports,
        sentMessages: mySentMessages,
        agentMemories: agentMemory.peekMemories(userId).map((m) => ({
          id: m.id,
          tier: m.tier,
          axis: m.axis,
          summary: m.summaryRedacted,
          signalWeight: m.signalWeight,
          confidence: m.confidence,
          sourceType: m.sourceType,
          createdAt: m.createdAt,
        })),
        preferencePosterior: agentMemory.peekPosterior(userId),
        auditHistory: [],
        transactionRecords: {
          dates: [...dates.values()]
            .filter((d) => d.userA === userId || d.userB === userId)
            .map((d) => ({ dateId: d.id, state: d.record.state })),
          checkins: [],
          paymentOrders: orders
            .filter((o) => o.userId === userId)
            .map((o) => ({ id: o.id, amountMinor: o.amountMinor, state: o.state })),
          refunds: [],
        },
      });
    },
    requestDeletion(userId) {
      const u = users.get(userId);
      if (u === undefined) throw new Error("user missing");
      if (u.deletion !== null) return Promise.resolve(u.deletion);
      const receipt: DeletionReceipt = {
        id: randomUUID(),
        status: "requested",
        requestedAt: currentNow,
        completedAt: null,
        attempts: 0,
        failureStage: null,
        retainedSummary: {},
      };
      u.deletion = receipt;
      return Promise.resolve(receipt);
    },
    deletionStatus(userId) {
      return Promise.resolve(users.get(userId)?.deletion ?? null);
    },
    claimDeletion(userId) {
      const u = users.get(userId);
      if (u?.deletion === null || u?.deletion === undefined) return Promise.resolve(false);
      if (u.deletion.status !== "requested" && u.deletion.status !== "failed") {
        return Promise.resolve(false);
      }
      u.deletion = {
        ...u.deletion,
        status: "purging",
        attempts: u.deletion.attempts + 1,
      };
      return Promise.resolve(true);
    },
    pendingDeletionUserIds(limit) {
      const ids = [...users.values()]
        .filter((u) => u.deletion?.status === "requested" || u.deletion?.status === "failed")
        .slice(0, limit)
        .map((u) => u.id);
      return Promise.resolve(ids);
    },
    photoIdsForDeletion(userId) {
      return Promise.resolve([...(users.get(userId)?.mediaAssetIds ?? [])]);
    },
    finalizeDeletion(userId) {
      const u = users.get(userId);
      if (u?.deletion === null || u?.deletion === undefined) throw new Error("missing deletion");
      u.status = "deleted";
      u.approved = undefined;
      u.draft = undefined;
      u.consents.clear();
      u.attestations.length = 0;
      u.mediaAssetIds.length = 0;
      agentMemory.purgeUser(userId);
      for (const s of sessions) {
        if (s.userId === userId) s.revoked = true;
      }
      const myOrderCount = orders.filter((o) => o.userId === userId).length;
      const done: DeletionReceipt = {
        ...u.deletion,
        status: "completed",
        completedAt: currentNow,
        failureStage: null,
        retainedSummary: { payment_orders: myOrderCount },
      };
      u.deletion = done;
      return Promise.resolve(done);
    },
    failDeletion(userId, stage) {
      const u = users.get(userId);
      if (u?.deletion !== null && u?.deletion !== undefined) {
        u.deletion = { ...u.deletion, status: "failed", failureStage: stage };
      }
      return Promise.resolve();
    },
  };

  const privacyService = createPrivacyService({
    repository: privacyRepo,
    media: {
      remove(ownerUserId, assetId) {
        removedMedia.push(`${ownerUserId}:${assetId}`);
        return Promise.resolve();
      },
    },
  });

  const homeRepo: HomeRepository = {
    forUser(userId, now): Promise<HomeSnapshot | null> {
      const u = users.get(userId);
      if (u === undefined || u.status === "deleted") return Promise.resolve(null);

      const elig = eligibility(u.attestations, now, {
        provider: identityProvider.name,
        requireRealPerson: true,
      });
      const verification: "not_started" | "pending" | "verified" = elig.eligible
        ? "verified"
        : u.attestations.length > 0
          ? "pending"
          : "not_started";
      const profileApproved = u.approved !== undefined;

      const activeStates = new Set<DateState>([
        "INVITED",
        "BOTH_ACCEPTED",
        "PAYMENT_PENDING",
        "BOTH_PAID",
        "VENUE_RESERVED",
        "CONFIRMED",
        "VENUE_UNAVAILABLE",
        "CHECKIN_PARTIAL",
        "BOTH_CHECKED_IN",
        "REVEALED",
      ]);

      let upcoming: HomeSnapshot["upcoming"] = null;
      for (const d of [...dates.values()].reverse()) {
        if (d.userA !== userId && d.userB !== userId) continue;
        if (!activeStates.has(d.record.state)) continue;
        const party: Party = d.userA === userId ? "A" : "B";
        const inv = party === "A" ? d.inviteA : d.inviteB;
        if (inv.status === "declined" || inv.status === "expired" || inv.status === "withdrawn") {
          continue;
        }
        const myOrder = orders.filter((o) => o.dateId === d.id && o.userId === userId).pop();
        const paymentState = myOrder?.state ?? null;
        const status =
          d.record.state === "REVEALED"
            ? "revealed"
            : d.record.state === "CONFIRMED" ||
                d.record.state === "CHECKIN_PARTIAL" ||
                d.record.state === "BOTH_CHECKED_IN" ||
                d.record.state === "BOTH_PAID" ||
                d.record.state === "VENUE_RESERVED"
              ? "confirmed"
              : d.record.state === "BOTH_ACCEPTED" || d.record.state === "PAYMENT_PENDING"
                ? paymentState === "PAID"
                  ? "confirmed"
                  : "payment_pending"
                : inv.status === "accepted"
                  ? "accepted"
                  : "awaiting_you";
        const zh = !(d.region.startsWith("US_") || d.region.startsWith("CA_"));
        const resolvedMeeting =
          d.meetingPlan === null
            ? undefined
            : (meetingFor(d.id, d.record.state, party, d.meetingPlan, zh) ?? null);
        upcoming = {
          ...(resolvedMeeting === undefined ? {} : { meeting: resolvedMeeting }),
          id: d.id,
          startsAt: d.startsAt.toISOString(),
          endsAt: d.endsAt.toISOString(),
          timeZone: d.timeZone,
          venueName: d.venueName,
          venueAddress: d.venueAddress,
          venueCategory: d.venueCategory,
          venueNeighborhood: d.venueNeighborhood,
          isPublicSpace: true,
          safetyBadge: d.safetyBadge,
          safeHoursVerified: d.safeHoursVerified,
          matchReasons: d.matchReasons,
          ...(d.chemistryArchetype === null ? {} : { chemistryArchetype: d.chemistryArchetype }),
          ...(d.icebreakerQuestion === null ? {} : { icebreakerQuestion: d.icebreakerQuestion }),
          counterpartAura: resolveDateCounterpartAura(d, userId),
          packageName:
            d.currency === "USD" || d.currency === "CAD"
              ? "Verified AA Micro-Date Package"
              : "双人见面套餐（AA 各自支付）",
          amountMinor: myOrder?.amountMinor ?? d.amountMinor,
          currency: myOrder?.currency ?? d.currency,
          cancelRule: cancellationRuleSummary(),
          status,
          dateState: d.record.state,
          paymentState,
          checkedIn: d.record.checkedIn[party],
          bothCheckedIn: d.record.checkedIn.A && d.record.checkedIn.B,
        };
        break;
      }

      let pendingFeedback: HomeSnapshot["pendingFeedback"] = null;
      for (const d of [...dates.values()].reverse()) {
        if (d.userA !== userId && d.userB !== userId) continue;
        if (d.record.state === "POST_DATE_FEEDBACK" && !d.feedback.has(userId)) {
          pendingFeedback = {
            dateId: d.id,
            venueName: d.venueName,
            endsAt: d.endsAt.toISOString(),
          };
          break;
        }
      }

      const relItems = [...relationships.values()]
        .filter((r) => (r.userA === userId || r.userB === userId) && r.mutual)
        .map((r, idx) => {
          const refusal = chatRefusal(chatStateFor(r, userId));
          const open = refusal === null || refusal === "no_consent";
          return {
            id: r.id,
            dateId: r.dateId,
            sharedName: `缘分好友 #${String(idx + 1)}`,
            metOn: r.createdAt.toISOString().slice(0, 10),
            chatOpen: open,
            canSend: refusal === null,
          };
        });

      const matchingPaused = u.status === "paused";
      let state: HomeSnapshot["state"] = "new";
      if (upcoming !== null) state = "booked";
      else if (relItems.some((r) => r.chatOpen) || (matchingPaused && relItems.length > 0)) {
        state = "in_relationship";
      } else if (profileApproved) {
        state = "matching";
      }

      return Promise.resolve({
        state,
        personalAura: resolveUserPersonalAura(userId),
        upcoming,
        pendingFeedback,
        relationships: relItems,
        soulMirrorInsight: agentMemory.peekPosterior(userId)?.divergenceInsight ?? null,
        me: {
          verification,
          matchingPaused,
          profileApproved,
        },
      });
    },
    registerPushToken(userId, platform, token) {
      ensureUser(userId);
      users.get(userId)?.pushTokens.push({ platform, token });
      return Promise.resolve();
    },
  };

  const pushLookup: PushTokenLookup = {
    tokensForUsers(userIds) {
      const out: { userId: string; platform: "ios" | "android" | "web"; token: string }[] = [];
      for (const uid of new Set(userIds)) {
        const u = users.get(uid);
        if (u === undefined) continue;
        for (const item of u.pushTokens) {
          out.push({ userId: uid, platform: item.platform, token: item.token });
        }
      }
      return Promise.resolve(out);
    },
    tokensForDate(dateId) {
      const d = dates.get(dateId);
      if (d === undefined) return Promise.resolve([]);
      return this.tokensForUsers([d.userA, d.userB]);
    },
    tokensForProviderOrder(providerName, providerOrderId) {
      const ord = orders.find(
        (o) => o.provider === providerName && o.providerOrderId === providerOrderId,
      );
      if (ord === undefined) return Promise.resolve([]);
      return this.tokensForDate === undefined
        ? Promise.resolve([])
        : this.tokensForDate(ord.dateId);
    },
  };

  const pushNotifier: PushNotifier =
    options.pushNotifier ??
    createNoopPushNotifier({
      lookup: pushLookup,
      onDispatch: (envelope) => {
        dispatchedPushes.push(envelope);
      },
    });

  const ACTIVE_ADMIN_DATE_STATES = new Set<DateState>([
    "INVITED",
    "BOTH_ACCEPTED",
    "PAYMENT_PENDING",
    "BOTH_PAID",
    "VENUE_RESERVED",
    "CONFIRMED",
    "VENUE_UNAVAILABLE",
    "CHECKIN_PARTIAL",
    "BOTH_CHECKED_IN",
    "REVEALED",
    "SAFETY_HOLD",
  ]);

  function toAdminReportView(r: StoredSafetyReport): AdminReportView {
    const subject = users.get(r.subjectId);
    return {
      id: r.id,
      dateId: r.dateId,
      reporterRef: pseudonymOf(r.reporterId),
      subjectRef: pseudonymOf(r.subjectId),
      category: r.category,
      risk: riskOf(r.category),
      status: r.state,
      reviewStage: r.state !== "open" ? "resolved" : r.underReview ? "under_review" : "open",
      decision: r.decision,
      effect: {
        accountSuspended: subject?.status === "suspended",
        matchHoldActive: (subject?.matchHoldAt ?? null) !== null,
      },
      createdAt: r.createdAt,
      decidedAt: r.decidedAt,
    };
  }

  function releaseSubjectHoldIfClear(subjectId: string): void {
    const subject = users.get(subjectId);
    if (subject === undefined) return;
    const stillHasHighOpen = safetyReports.some(
      (r) => r.subjectId === subjectId && r.state === "open" && riskOf(r.category) === "high",
    );
    if (!stillHasHighOpen) {
      subject.matchHoldAt = null;
    }
  }

  interface StoredHarnessVenue {
    readonly id: string;
    name: string;
    region: string;
    category: SafeVenueCategory;
    neighborhood: string | null;
    status: AdminVenueStatus;
    amountMinor: number;
    currency: string;
  }

  const storedVenues: StoredHarnessVenue[] = [
    {
      id: "00000000-0000-4000-8000-000000000001",
      name: "不期手冲咖啡馆 · 天河店",
      region: "GZ_CORE",
      category: "public_cafe",
      neighborhood: "天河体育中心",
      status: "active",
      amountMinor: 8_800,
      currency: "CNY",
    },
    {
      id: "00000000-0000-4000-8000-000000000002",
      name: "不期合作茶书房 · 越秀店",
      region: "GZ_CORE",
      category: "bookstore_cafe",
      neighborhood: "越秀东山口",
      status: "active",
      amountMinor: 8_800,
      currency: "CNY",
    },
  ];

  function syncVenuesFromDates(): StoredHarnessVenue[] {
    for (const d of dates.values()) {
      if (!storedVenues.some((v) => v.name === d.venueName)) {
        storedVenues.push({
          id: `00000000-0000-4000-8000-${String(storedVenues.length + 1).padStart(12, "0")}`,
          name: d.venueName,
          region: d.region,
          category: d.venueCategory,
          neighborhood: d.venueNeighborhood,
          status: "active",
          amountMinor: d.amountMinor,
          currency: d.currency,
        });
      }
    }
    return storedVenues;
  }

  function toAdminVenueView(
    v: StoredHarnessVenue,
    countsByName: ReadonlyMap<string, number>,
  ): AdminVenueView {
    return {
      id: v.id,
      name: v.name,
      region: v.region,
      category: v.category,
      neighborhood: v.neighborhood,
      isPublicSpace: true,
      safeHoursWindow: "10:00-21:30",
      status: v.status,
      active: v.status === "active",
      amountMinor: v.amountMinor,
      currency: v.currency,
      scheduledDatesCount: countsByName.get(v.name) ?? 0,
    };
  }

  function activeDateCountsByVenueName(): Map<string, number> {
    const counts = new Map<string, number>();
    for (const d of dates.values()) {
      if (ACTIVE_ADMIN_DATE_STATES.has(d.record.state)) {
        counts.set(d.venueName, (counts.get(d.venueName) ?? 0) + 1);
      }
    }
    return counts;
  }

  function toAdminUserView(u: UserState, now: Date): AdminUserView {
    const facts = u.approved?.facts ?? NO_FACTS;
    const regionFact = facts.get("self.city_region")?.value;
    const region = typeof regionFact === "string" ? regionFact : null;
    const kycVerified = eligibility(u.attestations, now, {
      provider: identityProvider.name,
      requireRealPerson: false,
    }).eligible;
    const birthFact = facts.get("self.birth_year");
    const adultFromBirthYear =
      birthFact?.provenance === "confirmed" &&
      typeof birthFact.value === "number" &&
      Number.isInteger(birthFact.value) &&
      now.getUTCFullYear() - birthFact.value >= 18 &&
      now.getUTCFullYear() - birthFact.value <= 100;
    const ageVerified = kycVerified || adultFromBirthYear;
    const matchReady =
      u.status === "active" &&
      u.matchHoldAt === null &&
      u.approved !== undefined &&
      ageVerified &&
      missingForScheduling(facts).length === 0;

    const telemetryChannel =
      telemetry.events.find(
        (e) =>
          e.userId === u.id &&
          (e.channel === "agent_pair" ||
            e.channel === "agent_register" ||
            e.channel === "web_json_paste"),
      )?.channel ?? null;
    const hasByoMemory = agentMemory
      .peekMemories(u.id)
      .some((m) => m.sourceType === "byo_ai_import");
    const hasPhone = [...usersByPhoneHash.values()].includes(u.id);
    const onboardingChannel =
      telemetryChannel ??
      (hasByoMemory ? "web_json_paste" : hasPhone ? "phone_otp" : "agent_register");

    const resolvedAura = resolveUserPersonalAura(u.id);
    const personalAura: CuratedAuraId = isCuratedAuraId(resolvedAura)
      ? resolvedAura
      : resolvePersonalAura({ facts });

    let datesCount = 0;
    for (const d of dates.values()) {
      if (d.userA === u.id || d.userB === u.id) datesCount += 1;
    }

    return {
      id: u.id,
      userRef: pseudonymOf(u.id),
      status: u.status === "deleted" ? "suspended" : u.status,
      region,
      onboardingChannel,
      personalAura,
      ageVerified,
      matchReady,
      datesCount,
      createdAt: u.createdAt,
    };
  }

  const HARNESS_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  const adminRepo: AdminRepository = {
    overview(now): Promise<AdminDbOverview> {
      const nonDeletedUsers = [...users.values()].filter((u) => u.status !== "deleted");
      const verifiedCount = nonDeletedUsers.filter(
        (u) =>
          eligibility(u.attestations, now, {
            provider: identityProvider.name,
            requireRealPerson: true,
          }).eligible,
      ).length;

      const datesByState: Record<string, number> = {};
      let activeDatesTotal = 0;
      for (const d of dates.values()) {
        datesByState[d.record.state] = (datesByState[d.record.state] ?? 0) + 1;
        if (ACTIVE_ADMIN_DATE_STATES.has(d.record.state)) activeDatesTotal += 1;
      }
      const allVenues = syncVenuesFromDates();

      return Promise.resolve({
        users: {
          total: nonDeletedUsers.length,
          active: nonDeletedUsers.filter((u) => u.status === "active").length,
          paused: nonDeletedUsers.filter((u) => u.status === "paused").length,
          suspended: nonDeletedUsers.filter((u) => u.status === "suspended").length,
          verified: verifiedCount,
        },
        datesByState,
        activeDatesTotal,
        safetyReports: {
          open: safetyReports.filter((r) => r.state === "open").length,
          highRiskOpen: safetyReports.filter(
            (r) => r.state === "open" && riskOf(r.category) === "high",
          ).length,
          underReview: safetyReports.filter((r) => r.state === "open" && r.underReview).length,
          actioned: safetyReports.filter((r) => r.state === "actioned").length,
          dismissed: safetyReports.filter((r) => r.state === "dismissed").length,
          overturned: safetyReports.filter((r) => r.state === "overturned").length,
        },
        payments: {
          paidOrders: orders.filter((o) => o.state === "PAID").length,
          pendingRefunds: refunds.filter((r) => r.state !== "SUCCEEDED" && r.state !== "FAILED")
            .length,
        },
        venues: {
          active: allVenues.filter((v) => v.status === "active").length,
          total: allVenues.length,
        },
        soulmateIntelligence: {
          memoryProfilesActive: agentMemory.profileCount(),
          episodicOutcomesTotal: agentMemory.episodicCount(),
          preferenceDivergencesDetected: agentMemory.divergenceCount(),
        },
      });
    },

    listReports(limit = 50): Promise<readonly AdminReportView[]> {
      const sorted = [...safetyReports]
        .sort((a, b) => {
          const openDiff = Number(b.state === "open") - Number(a.state === "open");
          if (openDiff !== 0) return openDiff;
          const riskDiff =
            Number(riskOf(b.category) === "high") - Number(riskOf(a.category) === "high");
          if (riskDiff !== 0) return riskDiff;
          return b.createdAt.getTime() - a.createdAt.getTime();
        })
        .slice(0, limit);
      return Promise.resolve(sorted.map(toAdminReportView));
    },

    resolveReport({ reportId, decision, reason, operatorId, now }): Promise<ResolveReportOutcome> {
      return withLock(`report:${reportId}`, () => {
        const found = safetyReports.find((r) => r.id === reportId);
        if (found === undefined) {
          staffAudits.push({
            action: "admin.safety.report_not_found",
            operatorId,
            objectType: "safety_report",
            objectId: reportId,
            metadata: {},
            recordedAt: now,
          });
          return { kind: "not_found" as const };
        }

        if (decision === "under_review") {
          if (found.state !== "open") {
            return {
              kind: "conflict" as const,
              message: "Only open safety reports can be marked under review.",
            };
          }
          found.underReview = true;
          const subject = users.get(found.subjectId);
          if (subject?.matchHoldAt === null) {
            subject.matchHoldAt = now;
          }
          staffAudits.push({
            action: "admin.safety.under_review",
            operatorId,
            objectType: "safety_report",
            objectId: reportId,
            metadata: { reason },
            recordedAt: now,
          });
          return { kind: "resolved" as const, report: toAdminReportView(found) };
        }

        if (decision === "overturn_appeal") {
          if (found.state !== "actioned") {
            return {
              kind: "conflict" as const,
              message: "Only actioned safety reports can be overturned on appeal.",
            };
          }
          found.state = "overturned";
          const subject = users.get(found.subjectId);
          const otherSuspend = safetyReports.some(
            (r) =>
              r.subjectId === found.subjectId && r.state === "actioned" && r.decision === "suspend",
          );
          if (subject?.status === "suspended" && !otherSuspend) {
            subject.status = "active";
          }
          releaseSubjectHoldIfClear(found.subjectId);
          staffAudits.push({
            action: "admin.safety.appeal_overturned",
            operatorId,
            objectType: "safety_report",
            objectId: reportId,
            metadata: { reason },
            recordedAt: now,
          });
          return { kind: "resolved" as const, report: toAdminReportView(found) };
        }

        if (found.state !== "open") {
          return {
            kind: "conflict" as const,
            message: "This safety report has already been decided.",
          };
        }

        const effectiveDecision: SafetyDecision = decision === "uphold" ? "suspend" : decision;
        const effect = effectOf(effectiveDecision);
        found.state = effect.report;
        found.decision = effectiveDecision;
        found.decidedAt = now;
        found.decidedBy = operatorId;

        if (effect.suspend) {
          const subject = users.get(found.subjectId);
          if (subject !== undefined && subject.status !== "deleted") {
            subject.status = "suspended";
            subject.pausedReason = null;
          }
          staffAudits.push({
            action: "account.suspended",
            operatorId,
            objectType: "user",
            objectId: found.subjectId,
            metadata: { report_id: reportId },
            recordedAt: now,
          });
        }
        if (effect.releaseHold) {
          releaseSubjectHoldIfClear(found.subjectId);
        }
        staffAudits.push({
          action: "admin.safety.decided",
          operatorId,
          objectType: "safety_report",
          objectId: reportId,
          metadata: { decision: effectiveDecision, requested_decision: decision, reason },
          recordedAt: now,
        });
        return { kind: "resolved" as const, report: toAdminReportView(found) };
      });
    },

    listDates(limit = 50): Promise<readonly AdminDateView[]> {
      const list: AdminDateView[] = [...dates.values()]
        .reverse()
        .slice(0, limit)
        .map((d) => {
          const dateOrders = orders.filter((o) => o.dateId === d.id);
          const paidCount = dateOrders.filter((o) => o.state === "PAID").length;
          const refundedCount = dateOrders.filter(
            (o) =>
              o.state === "REFUND_REQUESTED" ||
              o.state === "PARTIALLY_REFUNDED" ||
              o.state === "REFUNDED",
          ).length;
          const checkedInCount = (d.record.checkedIn.A ? 1 : 0) + (d.record.checkedIn.B ? 1 : 0);
          const revealed =
            d.record.state === "REVEALED" ||
            (checkedInCount === 2 &&
              (d.record.state === "COMPLETED" ||
                d.record.state === "POST_DATE_FEEDBACK" ||
                d.record.state === "CLOSED"));
          return {
            id: d.id,
            partyARef: pseudonymOf(d.userA),
            partyBRef: pseudonymOf(d.userB),
            venueName: d.venueName,
            venueCategory: d.venueCategory,
            isPublicSpace: true,
            safeHoursVerified: d.safeHoursVerified,
            scheduledAt: d.startsAt,
            endsAt: d.endsAt,
            dateState: d.record.state,
            amountMinor: d.amountMinor,
            currency: d.currency,
            payments: { paidCount, refundedCount },
            checkins: { checkedInCount, revealed },
          };
        });
      return Promise.resolve(list);
    },

    forceMajeureDate({ dateId, reason, operatorId, provider, now }): Promise<ForceMajeureOutcome> {
      return withLock(`date:${dateId}`, async () => {
        const d = dates.get(dateId);
        if (d === undefined) {
          staffAudits.push({
            action: "admin.date.force_majeure_not_found",
            operatorId,
            objectType: "date",
            objectId: dateId,
            metadata: {},
            recordedAt: now,
          });
          return { kind: "not_found" as const };
        }

        const cancelRes =
          d.record.state === "SAFETY_HOLD"
            ? transition(
                d.record,
                { type: "SAFETY_RESOLVED", resolution: "cancel" },
                { kind: "staff", role: "safety" },
              )
            : transition(d.record, { type: "CANCEL" }, { kind: "staff", role: "ops" });

        if (!cancelRes.ok) {
          staffAudits.push({
            action: "admin.date.force_majeure_refused",
            operatorId,
            objectType: "date",
            objectId: dateId,
            metadata: { state: d.record.state },
            recordedAt: now,
          });
          return { kind: "wrong_state" as const, dateState: d.record.state };
        }
        d.record = cancelRes.date;
        if (d.inviteA.status === "pending") d.inviteA.status = "withdrawn";
        if (d.inviteB.status === "pending") d.inviteB.status = "withdrawn";

        const paidOrders = orders.filter((o) => o.dateId === dateId && o.state === "PAID");
        let refundedOrders = 0;
        let totalRefundMinor = 0;
        let allSettled = true;

        for (const ord of paidOrders) {
          const policy = decideRefundPolicy({
            amountMinor: ord.amountMinor,
            startsAt: d.startsAt,
            cancelledAt: now,
            reason: "venue_unavailable",
          });
          if (policy.refundMinor > 0 && ord.providerOrderId !== null) {
            const key = idempotencyKey(dateId, ord.userId, "refund_force_majeure", 1);
            const res = await provider.requestRefund({
              providerOrderId: ord.providerOrderId,
              amountMinor: policy.refundMinor,
              currency: ord.currency,
              idempotencyKey: key,
              reason: "venue_unavailable",
            });
            REFUND_LIFECYCLE.assertCan("REQUESTED", res.state);
            refunds.push({
              id: randomUUID(),
              orderId: ord.id,
              amountMinor: policy.refundMinor,
              state: res.state,
              reason: "venue_unavailable",
              providerRefundId: res.providerRefundId,
              settledAt: res.settledAt,
            });
            const targetState: PaymentState =
              res.state === "SUCCEEDED" ? "REFUNDED" : "REFUND_REQUESTED";
            PAYMENT_LIFECYCLE.assertCan(ord.state, targetState);
            ord.state = targetState;
            refundedOrders += 1;
            totalRefundMinor += policy.refundMinor;
            if (res.state !== "SUCCEEDED") allSettled = false;
          }
        }

        if (allSettled && d.record.state === "CANCELLED_REFUND_PENDING") {
          d.record = applyMachine(
            d.record,
            { type: "REFUND_SETTLED" },
            { kind: "system", source: "payments" },
          );
        }

        staffAudits.push({
          action: "admin.date.force_majeure",
          operatorId,
          objectType: "date",
          objectId: dateId,
          metadata: {
            reason,
            date_state: d.record.state,
            refunded_orders: refundedOrders,
            total_refund_minor: totalRefundMinor,
            tier: "full_force_majeure",
          },
          recordedAt: now,
        });

        return {
          kind: "cancelled" as const,
          dateId,
          dateState: d.record.state,
          refundedOrders,
          totalRefundMinor,
          percentage: 100 as const,
          tier: "full_force_majeure" as const,
          participantIds: [d.userA, d.userB] as const,
        };
      });
    },

    listVenues(limit = 50): Promise<readonly AdminVenueView[]> {
      const counts = activeDateCountsByVenueName();
      const venues = syncVenuesFromDates()
        .slice(0, limit)
        .map((v) => toAdminVenueView(v, counts));
      return Promise.resolve(venues);
    },

    analytics(now, rawDays = 7): Promise<AdminAnalyticsView> {
      const windowDays = Number.isInteger(rawDays) && rawDays >= 1 ? Math.min(rawDays, 30) : 7;
      const startDayUtc = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (windowDays - 1)),
      );
      const eventsInWindow = telemetry.events.filter((e) => e.createdAt >= startDayUtc);
      const ev = (name: string) => eventsInWindow.filter((e) => e.eventName === name).length;
      const ch = (channel: string) => eventsInWindow.filter((e) => e.channel === channel).length;

      const userViews = [...users.values()]
        .filter((u) => u.status !== "deleted")
        .map((u) => toAdminUserView(u, now));
      const matchReadyUsers = userViews.filter((u) => u.matchReady).length;
      const approvedUsersInWindow = [...users.values()].filter(
        (u) => u.status !== "deleted" && u.approved !== undefined && u.createdAt >= startDayUtc,
      ).length;

      const pairCodesCreated = ev("pair_code_created");
      const onboardingCompleted = Math.max(
        ev("pair_completed") + ev("agent_registered") + ev("web_ai_imported"),
        approvedUsersInWindow,
      );
      const skillMdFetched = Math.max(
        ev("skill_md_fetched"),
        pairCodesCreated + onboardingCompleted,
      );

      const allDates = [...dates.values()];
      const liveDatesCheckedIn = allDates.filter(
        (d) => d.record.checkedIn.A || d.record.checkedIn.B,
      ).length;
      const liveMutuals = [...relationships.values()].filter((r) => r.mutual).length;
      const liveContactsSwapped = [...relationships.values()].filter(
        (r) => r.contacts.size >= 2,
      ).length;

      const dailySeries = Array.from({ length: windowDays }, (_, idx) => {
        const dayDate = new Date(startDayUtc.getTime() + idx * 86_400_000);
        const key = dayDate.toISOString().slice(0, 10);
        const dayEvents = eventsInWindow.filter(
          (e) => e.createdAt.toISOString().slice(0, 10) === key,
        );
        const evOnb = dayEvents.filter(
          (e) =>
            e.eventName === "pair_completed" ||
            e.eventName === "agent_registered" ||
            e.eventName === "web_ai_imported",
        ).length;
        const usersOnDay = userViews.filter(
          (u) => u.createdAt.toISOString().slice(0, 10) === key,
        ).length;
        return {
          date: key,
          onboarded: Math.max(evOnb, usersOnDay),
          datesArranged: dayEvents.filter((e) => e.eventName === "date_arranged").length,
          checkedIn: dayEvents.filter((e) => e.eventName === "date_checked_in").length,
          mutuals: dayEvents.filter((e) => e.eventName === "mutual_connection_unlocked").length,
        };
      });

      const allVenues = syncVenuesFromDates();
      const corridorMap = new Map<
        string,
        { activeUsers: number; matchReadyUsers: number; activeVenues: number; activeDates: number }
      >();
      const ensureCorridor = (reg: string) => {
        let entry = corridorMap.get(reg);
        if (entry === undefined) {
          entry = { activeUsers: 0, matchReadyUsers: 0, activeVenues: 0, activeDates: 0 };
          corridorMap.set(reg, entry);
        }
        return entry;
      };
      ensureCorridor("US_SV");
      ensureCorridor("US_SF");
      for (const u of userViews) {
        if (u.region === null) continue;
        const entry = ensureCorridor(u.region);
        if (u.status === "active") entry.activeUsers += 1;
        if (u.matchReady) entry.matchReadyUsers += 1;
      }
      for (const v of allVenues) {
        if (v.status === "active") {
          ensureCorridor(v.region).activeVenues += 1;
        }
      }
      for (const d of allDates) {
        if (ACTIVE_ADMIN_DATE_STATES.has(d.record.state)) {
          ensureCorridor(d.region).activeDates += 1;
        }
      }

      const auraCounts = new Map<string, number>();
      for (const auraId of CURATED_AURA_IDS) auraCounts.set(auraId, 0);
      for (const u of userViews) {
        auraCounts.set(u.personalAura, (auraCounts.get(u.personalAura) ?? 0) + 1);
      }

      const countsByVenue = activeDateCountsByVenueName();
      const neighborhoodMap = new Map<
        string,
        { neighborhood: string; region: string; venuesCount: number; activeDates: number }
      >();
      for (const v of allVenues) {
        const nb = v.neighborhood ?? v.region;
        const key = `${v.region}::${nb}`;
        const existing = neighborhoodMap.get(key) ?? {
          neighborhood: nb,
          region: v.region,
          venuesCount: 0,
          activeDates: 0,
        };
        if (v.status === "active") existing.venuesCount += 1;
        existing.activeDates += countsByVenue.get(v.name) ?? 0;
        neighborhoodMap.set(key, existing);
      }

      return Promise.resolve({
        windowDays,
        generatedAt: now,
        funnel: {
          skillMdFetched,
          pairCodesCreated,
          onboardingCompleted,
          matchReadyUsers,
          datesArranged: Math.max(ev("date_arranged"), allDates.length),
          datesCheckedIn: Math.max(ev("date_checked_in"), liveDatesCheckedIn),
          mutualConnections: Math.max(ev("mutual_connection_unlocked"), liveMutuals),
          contactsSwapped: Math.max(ev("contact_swapped"), liveContactsSwapped),
        },
        channels: {
          agentPair: ch("agent_pair"),
          agentRegister: ch("agent_register"),
          webJsonPaste: ch("web_json_paste"),
          claimCode: ch("claim_code"),
        },
        dailySeries,
        corridors: [...corridorMap.entries()].map(([region, c]) => ({ region, ...c })),
        auras: [...auraCounts.entries()]
          .map(([auraId, count]) => ({ auraId, count }))
          .sort((a, b) => b.count - a.count || a.auraId.localeCompare(b.auraId)),
        neighborhoods: [...neighborhoodMap.values()].sort(
          (a, b) =>
            b.activeDates - a.activeDates ||
            b.venuesCount - a.venuesCount ||
            a.neighborhood.localeCompare(b.neighborhood),
        ),
      });
    },

    listUsers(options = {}): Promise<readonly AdminUserView[]> {
      const limit = options.limit ?? 100;
      const now = options.now ?? currentNow;
      const list = [...users.values()]
        .filter(
          (u) =>
            u.status !== "deleted" && (options.status === undefined || u.status === options.status),
        )
        .reverse()
        .slice(0, limit)
        .map((u) => toAdminUserView(u, now));
      return Promise.resolve(list);
    },

    setUserStatus({ userId, status, reason, operatorId, now }): Promise<SetUserStatusOutcome> {
      return withLock(`user:${userId}`, () => {
        const u = users.get(userId);
        if (u === undefined || u.status === "deleted") {
          staffAudits.push({
            action: "admin.user.not_found",
            operatorId,
            objectType: "user",
            objectId: userId,
            metadata: {},
            recordedAt: now,
          });
          return { kind: "not_found" as const };
        }
        const previousStatus = u.status;
        if (status === "active") {
          u.status = "active";
          u.pausedReason = null;
          u.matchHoldAt = null;
        } else if (status === "paused") {
          u.status = "paused";
          u.pausedReason = u.pausedReason ?? "break";
        } else {
          u.status = "suspended";
          u.pausedReason = null;
          for (const s of sessions) {
            if (s.userId === userId) {
              s.revoked = true;
            }
          }
        }
        staffAudits.push({
          action: "admin.user.status_changed",
          operatorId,
          objectType: "user",
          objectId: userId,
          metadata: {
            previous_status: previousStatus,
            status,
            reason,
          },
          recordedAt: now,
        });
        return { kind: "updated" as const, user: toAdminUserView(u, now) };
      });
    },

    createVenue(input): Promise<AdminVenueView> {
      const created: StoredHarnessVenue = {
        id: randomUUID(),
        name: input.name,
        region: input.region,
        category: input.category,
        neighborhood: input.neighborhood,
        status: "active",
        amountMinor: input.amountMinor,
        currency: input.currency,
      };
      storedVenues.push(created);
      staffAudits.push({
        action: "admin.venue.created",
        operatorId: input.operatorId,
        objectType: "venue",
        objectId: created.id,
        metadata: {
          name: created.name,
          region: created.region,
          category: created.category,
          reason: input.reason,
        },
        recordedAt: input.now,
      });
      return Promise.resolve(toAdminVenueView(created, activeDateCountsByVenueName()));
    },

    setVenueStatus({ venueId, status, reason, operatorId, now }): Promise<SetVenueStatusOutcome> {
      return withLock(`venue:${venueId}`, () => {
        const all = syncVenuesFromDates();
        const found = all.find((v) => v.id === venueId);
        if (found === undefined) {
          staffAudits.push({
            action: "admin.venue.not_found",
            operatorId,
            objectType: "venue",
            objectId: venueId,
            metadata: {},
            recordedAt: now,
          });
          return { kind: "not_found" as const };
        }
        const previousStatus = found.status;
        found.status = status;
        staffAudits.push({
          action: "admin.venue.status_changed",
          operatorId,
          objectType: "venue",
          objectId: venueId,
          metadata: {
            previous_status: previousStatus,
            status,
            reason,
          },
          recordedAt: now,
        });
        return {
          kind: "updated" as const,
          venue: toAdminVenueView(found, activeDateCountsByVenueName()),
        };
      });
    },

    listAuditEvents(limit = 100): Promise<readonly AdminAuditEventView[]> {
      const cap = Math.min(Math.max(1, limit), 200);
      const events: AdminAuditEventView[] = [...staffAudits]
        .reverse()
        .slice(0, cap)
        .map((a, idx) => {
          const scrubbed = redactFields({ ...a.metadata });
          const cleanMeta: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(scrubbed)) {
            const low = k.toLowerCase();
            if (
              typeof v === "string" &&
              HARNESS_UUID_RE.test(v) &&
              (low === "user_id" ||
                low === "subject_id" ||
                low === "reporter_id" ||
                low === "initiator_user_id" ||
                low === "completed_user_id")
            ) {
              cleanMeta[k] = pseudonymOf(v);
            } else {
              cleanMeta[k] = v;
            }
          }
          const actorRef = HARNESS_UUID_RE.test(a.operatorId)
            ? `staff_${pseudonymOf(a.operatorId).slice(4)}`
            : a.operatorId;
          const objectId =
            a.objectId !== null &&
            (a.objectType === "user" || a.objectType === "account") &&
            HARNESS_UUID_RE.test(a.objectId)
              ? pseudonymOf(a.objectId)
              : a.objectId;
          return {
            id: `00000000-0000-4000-9000-${String(idx + 1).padStart(12, "0")}`,
            at: a.recordedAt,
            actorType: "staff",
            actorRef,
            action: a.action,
            objectType: a.objectType,
            objectId,
            metadata: cleanMeta,
          };
        });
      return Promise.resolve(events);
    },
  };

  const logs = captureLogs();
  const api = await createApi({
    env,
    logger: logs.logger,
    readiness: fixedReadiness(READY),
    auth,
    push: pushNotifier,
    telemetry,
    ...(options.corsOrigins === undefined ? {} : { corsOrigins: options.corsOrigins }),
    rateLimit: options.rateLimit ?? { max: 0, windowMs: 60_000 },
    admin: {
      repository: adminRepo,
      callers,
      adminUserIds: options.adminUserIds ?? [],
      operatorTokens: options.operatorTokens ?? [],
      paymentProvider,
      clock: () => currentNow,
    },
    invitations: {
      repository: invitationsRepo,
      account: accountRepo,
      feedback: feedbackRepo,
      relationships: relationshipsRepo,
      reveal: revealRepo,
      safety: safetyRepo,
      callers,
      clock: () => currentNow,
    },
    commercial: {
      env,
      callers,
      clock: () => currentNow,
      home: homeRepo,
      profile: {
        repository: profileRepo,
        interviews: interviewRepo,
        ai: options.aiProvider ?? createLocalInterviewProvider(),
        memory: agentMemory,
        consents: consentsRepo,
      },
      identity: {
        service: identityService,
        sandbox: fakeIdentity,
      },
      privacy: {
        service: privacyService,
        consents: consentsRepo,
      },
      payments: {
        repository: paymentsRepo,
        provider: paymentProvider,
        sandbox: sandboxPayment,
        paidBookingEnabled: options.paidBookingEnabled ?? true,
      },
      checkins: {
        repository: checkinsRepo,
        secret,
      },
    },
  });

  const fetchImpl: typeof fetch = async (input, init) => {
    const rawUrl =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const parsed = new URL(rawUrl, "https://api.serendipity.test");
    const headers: Record<string, string> = {};
    if (init?.headers !== undefined) {
      const h = new Headers(init.headers);
      h.forEach((v, k) => {
        headers[k] = v;
      });
    }
    const method = (init?.method ?? "GET").toUpperCase() as
      "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "OPTIONS";
    const body = typeof init?.body === "string" ? init.body : undefined;
    const injected = await api.app.inject({
      method,
      url: `${parsed.pathname}${parsed.search}`,
      headers,
      ...(body === undefined ? {} : { payload: body }),
    });
    const outHeaders = new Headers();
    for (const [k, v] of Object.entries(injected.headers)) {
      if (typeof v === "string") outHeaders.set(k, v);
      else if (Array.isArray(v)) outHeaders.set(k, v.join(", "));
    }
    const status = injected.statusCode;
    return new Response(status === 204 ? null : injected.body, {
      status,
      headers: outHeaders,
    });
  };

  return {
    api,
    logs,
    auth,
    sentSms,
    dispatchedPushes,
    staffAudits,
    chemistryAudits,
    agentMemory,
    telemetry,
    secret,
    webhookSecret,
    identitySecret,
    paymentProvider,
    sandboxPayment,
    fetchImpl,
    now: () => currentNow,
    advanceTimeMs(ms) {
      currentNow = new Date(currentNow.getTime() + ms);
      return currentNow;
    },
    setNow(next) {
      currentNow = next;
    },
    ensureUser,
    seedInvitedDate(input) {
      ensureUser(input.userA);
      ensureUser(input.userB);
      const id = input.dateId ?? randomUUID();
      let rec = createDate();
      rec = applyMachine(rec, { type: "VERIFIER_PASSED" }, { kind: "system", source: "verifier" });
      if (input.arranged === true) {
        rec = applyMachine(
          rec,
          { type: "MATCH_ARRANGED", paidBooking: false },
          { kind: "system", source: "booking" },
        );
      } else {
        rec = applyMachine(rec, { type: "INVITES_SENT" }, { kind: "system", source: "booking" });
      }
      const initialInviteStatus: InviteStatus = input.arranged === true ? "accepted" : "pending";
      const initialRespondedAt: Date | null = input.arranged === true ? currentNow : null;
      const region = input.region ?? "GZ_CORE";
      const timeZone = input.timeZone ?? timeZoneForRegion(region);
      // Default to 15:00 local (+8h => 07:00 UTC) two days ahead (60m micro-date inside 10:00-21:30)
      const defaultStart = new Date(
        Date.UTC(
          currentNow.getUTCFullYear(),
          currentNow.getUTCMonth(),
          currentNow.getUTCDate() + 2,
          7,
          0,
          0,
        ),
      );
      const startsAt =
        input.startsAt ??
        (defaultStart.getTime() > currentNow.getTime()
          ? defaultStart
          : new Date(currentNow.getTime() + 48 * 3_600_000));
      const endsAt = input.endsAt ?? new Date(startsAt.getTime() + 60 * 60_000);
      const expiresAt = input.expiresAt ?? new Date(currentNow.getTime() + 24 * 3_600_000);
      const currency = input.currency ?? (region.startsWith("US_") ? "USD" : "CNY");
      const venueCategory: SafeVenueCategory = input.venueCategory ?? "public_cafe";
      const defaultReasons =
        currency === "USD" || currency === "CAD"
          ? [
              "Aligned on intentional long-term dating · verified public specialty café",
              "Shared enthusiasm for specialty coffee & art exhibitions",
              "Harmonious calm social energy · 60-min AA micro-date in 10:00–21:30 safe hours",
            ]
          : [
              "双方都期待认真稳定的长期关系 · 已锁定认证公共精品咖啡馆",
              "在精品咖啡与看展阅读上有自然的话题契合",
              "生活节奏舒缓合拍 · 10:00–21:30 白天傍晚安全时段 60 分钟微约会",
            ];
      const stored: StoredDate = {
        id,
        userA: input.userA,
        userB: input.userB,
        record: rec,
        inviteA: {
          status: initialInviteStatus,
          expiresAt,
          respondedAt: initialRespondedAt,
        },
        inviteB: {
          status: initialInviteStatus,
          expiresAt,
          respondedAt: initialRespondedAt,
        },
        startsAt,
        endsAt,
        region,
        timeZone,
        venueName: input.venueName ?? "不期手冲咖啡馆 · 天河店",
        venueAddress: input.venueAddress ?? "广州市天河区体育东路 88 号",
        venueCategory,
        venueNeighborhood:
          input.venueNeighborhood === undefined ? "天河体育中心" : input.venueNeighborhood,
        isPublicSpace: true,
        safetyBadge: input.safetyBadge ?? DEFAULT_SAFETY_BADGE,
        safeHoursVerified: isSafeDateTimeWindow(startsAt, endsAt, timeZone),
        matchReasons: input.matchReasons ?? defaultReasons,
        chemistryArchetype: input.chemistryArchetype ?? null,
        icebreakerQuestion: input.icebreakerQuestion ?? null,
        meetingPlan: input.meetingPlan ?? null,
        latentVectors: { A: input.latentVectorA ?? null, B: input.latentVectorB ?? null },
        amountMinor: input.amountMinor ?? 8_800,
        currency,
        feedback: new Map(),
      };
      dates.set(id, stored);
      return stored;
    },
    getDate(dateId) {
      return dates.get(dateId);
    },
    getOrdersForDate(dateId) {
      return orders.filter((o) => o.dateId === dateId);
    },
    getRefundsForDate(dateId) {
      const dateOrderIds = new Set(orders.filter((o) => o.dateId === dateId).map((o) => o.id));
      return refunds.filter((r) => dateOrderIds.has(r.orderId));
    },
    endDateAndOpenFeedback(dateId) {
      const d = dates.get(dateId);
      if (d === undefined) throw new Error("date missing");
      if (d.record.state === "REVEALED") {
        d.record = applyMachine(
          d.record,
          { type: "DATE_ENDED" },
          { kind: "system", source: "scheduler" },
        );
      }
      if (d.record.state === "COMPLETED") {
        d.record = applyMachine(
          d.record,
          { type: "FEEDBACK_OPENED" },
          { kind: "system", source: "scheduler" },
        );
      }
    },
    closeFeedbackWindow(dateId) {
      const d = dates.get(dateId);
      if (d === undefined) throw new Error("date missing");
      d.record = applyMachine(
        d.record,
        { type: "FEEDBACK_CLOSED" },
        { kind: "system", source: "scheduler" },
      );
    },
    expireDate(dateId) {
      const d = dates.get(dateId);
      if (d === undefined) throw new Error("date missing");
      d.record = applyMachine(
        d.record,
        { type: "EXPIRE" },
        { kind: "system", source: "scheduler" },
      );
    },
    async processPendingDeletions() {
      const ids = await privacyRepo.pendingDeletionUserIds(50);
      const receipts: DeletionReceipt[] = [];
      for (const id of ids) {
        receipts.push(await privacyService.processDeletion(id));
      }
      return receipts;
    },
    async close() {
      await api.app.close();
    },
  };
}
