import type { FactKey, Facts, Proposal } from "@serendipity/profile";

export type InterviewMode = "voice" | "text";

export const SUBTEXT_AXES = [
  "social_energy",
  "conversation_depth",
  "novelty_drive",
  "emotional_warmth",
  "conflict_directness",
  "humor_playfulness",
  "attachment_security",
  "intellectual_curiosity",
] as const;
export type SubtextAxis = (typeof SUBTEXT_AXES)[number];

export interface SubtextInsight {
  readonly axis: SubtextAxis;
  readonly observation: string;
  readonly signalWeight: number;
  readonly confidence: number;
}

export interface InterviewTurn {
  readonly role: "user" | "assistant";
  readonly content: string;
}

export interface VoiceSessionOffer {
  readonly supported: boolean;
  readonly provider: string;
  readonly sessionToken: string | null;
  readonly wsUrl: string | null;
  readonly model: string | null;
  readonly fallbackReason: string | null;
}

export interface InterviewReply {
  readonly assistantText: string;
  readonly proposals: readonly Proposal[];
  readonly subtextInsights?: readonly SubtextInsight[];
  readonly suggestions: readonly string[];
  readonly nextMissingKey: FactKey | null;
  readonly complete: boolean;
}

export interface InterviewProvider {
  readonly name: string;
  startSession(facts: Facts, mode: InterviewMode): Promise<InterviewReply>;
  reply(
    history: readonly InterviewTurn[],
    userMessage: string,
    currentFacts: Facts,
  ): Promise<InterviewReply>;
  createVoiceSession(userId: string): Promise<VoiceSessionOffer>;
}
