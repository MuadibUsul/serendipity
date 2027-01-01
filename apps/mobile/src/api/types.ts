import type { AuraId, CuratedAuraId } from "@serendipity/ui";

import type { Session } from "../shell/state";

/** The four starting points of the AI page (PRD-001 §3.1). */
export const HOME_STATES = ["new", "matching", "booked", "in_relationship"] as const;
export type HomeState = (typeof HOME_STATES)[number];

export const SAFE_VENUE_CATEGORIES = [
  "public_cafe",
  "bookstore_cafe",
  "museum_cafe",
  "hotel_lounge",
  "public_library",
  "vinyl_music_cafe",
  "art_cinema_cafe",
  "botanical_garden_cafe",
] as const;
export type SafeVenueCategory = (typeof SAFE_VENUE_CATEGORIES)[number];

export const CHEMISTRY_ARCHETYPES = [
  "deep_resonance",
  "complementary_spark",
  "unexpected_soulmate",
  "calm_sanctuary",
] as const;
export type ChemistryArchetype = (typeof CHEMISTRY_ARCHETYPES)[number];

export const POST_DATE_ENERGIES = ["energized", "calm", "drained"] as const;
export type PostDateEnergy = (typeof POST_DATE_ENERGIES)[number];

export interface SubtextInsight {
  readonly axis: string;
  readonly observation: string;
  readonly signalWeight: number;
  readonly confidence: number;
}

export interface MeetingBrief {
  readonly role?: "ask" | "reply";
  readonly call?: string;
  readonly reply?: string;
  readonly nod?: string;
  readonly phrase: string;
  readonly tip: string;
  readonly opener: string;
}

export interface UpcomingDate {
  readonly meeting?: MeetingBrief | null;
  readonly id: string;
  /** UTC; shown in the venue's time zone. */
  readonly startsAt: string;
  readonly endsAt?: string | null;
  readonly timeZone: string;
  readonly venueName: string;
  readonly venueAddress: string;
  readonly venueCategory?: SafeVenueCategory;
  readonly venueNeighborhood?: string | null;
  readonly isPublicSpace?: boolean;
  readonly safetyBadge?: string;
  readonly safeHoursVerified?: boolean;
  readonly matchReasons?: readonly string[];
  readonly chemistryArchetype?: ChemistryArchetype;
  readonly icebreakerQuestion?: string | null;
  readonly pairedAura?: CuratedAuraId | null;
  readonly packageName: string;
  /** What this person pays, in minor units. Never the other person's share. */
  readonly amountMinor: number;
  readonly currency: string;
  readonly cancelRule: string;
}

export interface PendingFeedback {
  readonly dateId: string;
  readonly venueName: string;
  readonly endsAt: string;
}

export interface Relationship {
  readonly id: string;
  /** The name the other person chose to share after both opted in. */
  readonly sharedName: string;
  /** UTC date of the first meeting. */
  readonly metOn: string;
  readonly chatOpen: boolean;
  readonly canSend?: boolean;
  readonly dateId?: string;
}

export type VerificationStatus = "not_started" | "pending" | "verified";

export interface Me {
  readonly verification: VerificationStatus;
  readonly matchingPaused: boolean;
  readonly profileApproved?: boolean;
}

export interface Home {
  readonly state: HomeState;
  readonly upcoming: UpcomingDate | null;
  readonly pendingFeedback?: PendingFeedback | null;
  readonly relationships: readonly Relationship[];
  readonly me: Me;
  readonly soulMirrorInsight?: string | null;
  readonly personalAura?: AuraId;
  readonly schedulingMissing?: readonly string[];
}

export type SignInProblem = "invalid_phone" | "invalid_code" | "rate_limited" | "unavailable";

export type CodeResult =
  { readonly ok: true } | { readonly ok: false; readonly problem: SignInProblem };

export type SignInResult =
  | { readonly ok: true; readonly session: Session }
  | { readonly ok: false; readonly problem: SignInProblem };

export interface AgentPairStart {
  readonly pairCode: string;
  readonly expiresAt: string;
  readonly command: string;
}

export type AgentPairPollResult =
  | {
      readonly status: "pending" | "expired";
      readonly profileReady: boolean;
    }
  | {
      readonly status: "completed";
      readonly profileReady: boolean;
      readonly session: Session | null;
      readonly agentName?: string | null;
      readonly personalAura?: CuratedAuraId;
    };

export type AgentClaimResult =
  | { readonly ok: true; readonly session: Session }
  | { readonly ok: false; readonly problem: "invalid_code" | "rate_limited" | "unavailable" };

export type InterviewMode = "voice" | "text";

export interface InterviewTurn {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly content: string;
  readonly createdAt: string;
}

export interface InterviewStart {
  readonly sessionId: string;
  readonly mode: InterviewMode;
  readonly turns: readonly InterviewTurn[];
  readonly suggestions: readonly string[];
  readonly nextMissingKey: string | null;
  readonly complete: boolean;
  readonly missingRequired: readonly string[];
}

export interface InterviewTurnResult {
  readonly sessionId: string;
  readonly assistantText: string;
  readonly appliedKeys: readonly string[];
  readonly needsConsentFor: readonly string[];
  readonly suggestions: readonly string[];
  readonly nextMissingKey: string | null;
  readonly complete: boolean;
  readonly missingRequired: readonly string[];
  readonly subtextInsights?: readonly SubtextInsight[];
}

export interface VoiceSessionOffer {
  readonly supported: boolean;
  readonly provider: string;
  readonly sessionToken: string | null;
  readonly wsUrl: string | null;
  readonly model: string | null;
  readonly fallbackReason: string | null;
}

export interface ProfileFactItem {
  readonly key: string;
  readonly value: unknown;
  readonly provenance: "explicit" | "confirmed" | "inferred" | "outdated";
  readonly certainty: "high" | "medium" | "low";
  readonly visibility: "private" | "matching" | "signal";
  readonly required: boolean;
  readonly hard: boolean;
}

export interface ProfileVersionView {
  readonly id: string;
  readonly version: number;
  readonly state: string;
  readonly approvedAt: string | null;
  readonly facts: readonly ProfileFactItem[];
}

export interface ProfileOverview {
  readonly approved: ProfileVersionView | null;
  readonly draft: ProfileVersionView | null;
  readonly missingRequired: readonly string[];
}

export interface FactPatch {
  readonly key: string;
  readonly value?: unknown;
  readonly confirm?: boolean;
  readonly visibility?: "private" | "matching" | "signal";
  readonly remove?: boolean;
}

export type ExternalAiSource = "chatgpt" | "claude" | "other";

export interface ExternalImportPrompt {
  readonly version: string;
  readonly promptZh: string;
  readonly promptEn: string;
  readonly expectedKeys: readonly string[];
}

export interface ExternalImportResult {
  readonly source: ExternalAiSource;
  readonly draft: ProfileVersionView | null;
  readonly importedKeys: readonly string[];
  readonly ignoredCount: number;
  readonly needsConsentFor: readonly string[];
  readonly readyToApprove: boolean;
  readonly missingRequired: readonly string[];
  readonly subtextInsights?: readonly SubtextInsight[];
  readonly personalAura?: CuratedAuraId;
}

export interface DateRefundSummary {
  readonly amountMinor: number;
  readonly state: string;
  readonly reason?: string | null;
  readonly settledAt: string | null;
}

export interface DateStageView {
  readonly meeting?: MeetingBrief | null;
  readonly dateId: string;
  readonly invitationStatus: "awaiting_you" | "accepted" | "confirmed" | "declined" | "closed";
  readonly answerBy: string | null;
  readonly endsAt?: string | null;
  readonly dateState: string;
  readonly paidBookingEnabled: boolean;
  readonly orderState: string | null;
  readonly refund?: DateRefundSummary | null;
  readonly myCheckedIn: boolean;
  readonly bothCheckedIn: boolean;
  readonly revealed: boolean;
  readonly checkinCode: string | null;
  readonly safeHoursVerified?: boolean;
  readonly matchReasons?: readonly string[];
  readonly chemistryArchetype?: ChemistryArchetype | null;
  readonly icebreakerQuestion?: string | null;
  readonly pairedAura?: CuratedAuraId | null;
  readonly venueCategory?: SafeVenueCategory;
  readonly venueNeighborhood?: string | null;
  readonly safetyBadge?: string | null;
  readonly isPublicSpace?: boolean;
}

export interface PaymentCreationResult {
  readonly mode: "free" | "paid";
  readonly dateState: string;
  readonly checkoutUrl: string | null;
  readonly orderState: string | null;
}

export interface CancelResult {
  readonly dateState: string;
  readonly refundMinor: number;
  readonly percentage: 0 | 50 | 100;
}

export interface CheckinResult {
  readonly dateId: string;
  readonly dateState: string;
  readonly myCheckedIn: boolean;
  readonly bothCheckedIn: boolean;
  readonly revealed: boolean;
  readonly checkinCode: string;
}

export interface FeedbackSubmission {
  readonly feltSafe: boolean;
  readonly comfort: 1 | 2 | 3 | 4 | 5;
  readonly wantsToContinue: boolean;
  readonly decision?: "yes" | "no";
  readonly energyAfter?: PostDateEnergy;
  readonly feltUnexpectedSpark?: boolean;
}

export interface FeedbackResult {
  readonly status: "not_open" | "awaiting_you" | "thanks" | "mutual" | "closed";
}

export interface ChatMessageItem {
  readonly id: string;
  readonly mine: boolean;
  readonly body: string;
  readonly sentAt: string;
}

export interface RevealCard {
  readonly category: string;
  readonly item: string;
}

export interface RevealDeckView {
  readonly status: "open" | "closed" | "no_consent";
  readonly faceDown: readonly { readonly category: string; readonly remaining: number }[];
  readonly seen: readonly RevealCard[];
  readonly canFlip: boolean;
}

export type ContactKind = "wechat" | "phone" | "other";

export interface ContactCard {
  readonly kind: ContactKind;
  readonly value: string;
}

export interface ContactSwapView {
  readonly status: "open" | "waiting_other" | "swapped" | "closed";
  readonly mine: ContactCard | null;
  readonly theirs: ContactCard | null;
}

export interface ConsentItem {
  readonly scope: string;
  readonly version: number;
  readonly description: string;
  readonly granted: boolean;
  readonly grantedAt: string | null;
}

export interface ResumeStatusView {
  readonly status: string;
  readonly pausedReason: string | null;
  readonly needs: readonly string[];
  readonly keyPreferences: Readonly<Record<string, unknown>> | null;
}

export interface DeckSettingsView {
  readonly excluded: readonly string[];
  readonly included: readonly string[];
}

export interface IdentityStartResult {
  readonly providerRef: string;
  readonly url: string;
  readonly expiresAt: string;
}

export interface SafetyReportSummary {
  readonly id: string;
  readonly category: string;
  readonly createdAt: string;
  readonly status: string;
}

export interface DeletionReceiptView {
  readonly id: string;
  readonly status: string;
  readonly requestedAt: string;
  readonly completedAt: string | null;
}

export interface Api {
  requestCode(phone: string): Promise<CodeResult>;
  signIn(phone: string, code: string): Promise<SignInResult>;
  startAgentPair?(session?: Session): Promise<AgentPairStart>;
  pollAgentPair?(pairCode: string, session?: Session): Promise<AgentPairPollResult>;
  completeAgentPairWithPayload?(
    pairCode: string,
    rawProfile: string,
    agentName?: string,
  ): Promise<void>;
  claimAgentCode?(claimCode: string): Promise<AgentClaimResult>;
  completeSandboxAgentPair?(pairCode: string, session?: Session): Promise<void>;
  logout?(session: Session): Promise<void>;
  home(session: Session): Promise<Home>;
  setMatchingPaused(session: Session, paused: boolean): Promise<Me>;
  getResumeStatus?(session: Session): Promise<ResumeStatusView>;
  resumeMatching?(session: Session): Promise<Me>;
  registerPushToken?(
    session: Session,
    platform: "ios" | "android" | "web",
    token: string,
  ): Promise<void>;

  startInterview?(session: Session, mode: InterviewMode): Promise<InterviewStart>;
  sendInterviewTurn?(
    session: Session,
    message: string,
    mode: InterviewMode,
  ): Promise<InterviewTurnResult>;
  createVoiceSession?(session: Session): Promise<VoiceSessionOffer>;
  getExternalImportPrompt?(session: Session): Promise<ExternalImportPrompt>;
  importExternalPortrait?(
    session: Session,
    rawText: string,
    source?: ExternalAiSource,
  ): Promise<ExternalImportResult>;

  getProfile?(session: Session): Promise<ProfileOverview>;
  patchProfileFacts?(session: Session, facts: readonly FactPatch[]): Promise<ProfileOverview>;
  approveProfile?(session: Session): Promise<ProfileOverview>;

  startIdentityVerification?(session: Session): Promise<IdentityStartResult>;
  completeSandboxVerification?(session: Session, providerRef: string): Promise<VerificationStatus>;

  getDateStage?(session: Session, dateId: string): Promise<DateStageView>;
  acceptDate?(session: Session, dateId: string): Promise<DateStageView>;
  declineDate?(session: Session, dateId: string): Promise<DateStageView>;
  createPayment?(session: Session, dateId: string): Promise<PaymentCreationResult>;
  completeSandboxPayment?(session: Session, dateId: string): Promise<PaymentCreationResult>;
  cancelDate?(session: Session, dateId: string): Promise<CancelResult>;
  submitCheckin?(session: Session, dateId: string, code?: string): Promise<CheckinResult>;
  submitFeedback?(
    session: Session,
    dateId: string,
    input: FeedbackSubmission,
  ): Promise<FeedbackResult>;

  listMessages?(session: Session, relationshipId: string): Promise<readonly ChatMessageItem[]>;
  sendMessage?(session: Session, relationshipId: string, body: string): Promise<ChatMessageItem>;
  getCards?(session: Session, relationshipId: string): Promise<RevealDeckView>;
  flipCard?(session: Session, relationshipId: string, category: string): Promise<RevealCard>;
  getContact?(session: Session, relationshipId: string): Promise<ContactSwapView>;
  offerContact?(
    session: Session,
    relationshipId: string,
    card: ContactCard,
  ): Promise<ContactSwapView>;
  withdrawContact?(session: Session, relationshipId: string): Promise<ContactSwapView>;
  leaveRelationship?(session: Session, relationshipId: string): Promise<void>;
  blockRelationship?(session: Session, relationshipId: string): Promise<void>;

  reportDate?(session: Session, dateId: string, category: string, details?: string): Promise<void>;
  listMyReports?(session: Session): Promise<readonly SafetyReportSummary[]>;

  getDeckSettings?(session: Session): Promise<DeckSettingsView>;
  setDeckSettings?(session: Session, settings: DeckSettingsView): Promise<DeckSettingsView>;
  getConsents?(session: Session): Promise<readonly ConsentItem[]>;
  setConsent?(session: Session, scope: string, granted: boolean): Promise<ConsentItem>;
  exportMyData?(session: Session): Promise<Record<string, unknown>>;
  requestDeletion?(session: Session): Promise<DeletionReceiptView>;
  getDeletionStatus?(session: Session): Promise<DeletionReceiptView | null>;

  /** Available only in interactive demo/sandbox mode to trigger simulated progression. */
  simulateSandboxStep?(
    session: Session,
    step: "generate_match" | "advance_to_confirmed" | "advance_to_feedback" | "mutual_yes",
  ): Promise<void>;
}
