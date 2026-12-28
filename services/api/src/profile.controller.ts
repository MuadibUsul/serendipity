import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Optional,
  Patch,
  Post,
  Req,
} from "@nestjs/common";
import { buildExternalImportPrompt, parseExternalPortraitImport } from "@serendipity/ai-adapters";
import type { InterviewMode, InterviewProvider, SubtextInsight } from "@serendipity/ai-adapters";
import type {
  AgentMemoryRepository,
  ConsentAdminRepository,
  InterviewRepository,
  ProfileRepository,
  ProfileVersion,
} from "@serendipity/db";
import type { ProductTelemetryRepository } from "@serendipity/db/telemetry";
import {
  ProfileConsentMissing,
  ProfileNotApprovable,
  ProfileVersionLocked,
} from "@serendipity/db/profile";
import { LATENT_AXES, parseAestheticAuraHint, resolvePersonalAura } from "@serendipity/matching";
import type { SubtextSignal } from "@serendipity/matching";
import {
  NO_FACTS,
  VISIBILITIES,
  applyProposals,
  confirmFact,
  isFactKey,
  missingRequired,
  removeFact,
  setVisibility,
  specOf,
} from "@serendipity/profile";
import type { FactConsentScope, Facts, GrantedScopes, Visibility } from "@serendipity/profile";
import type { FastifyRequest } from "fastify";

import { isPlainObject, ownField } from "./body.js";
import type { Callers } from "./callers.js";
import { ApiError } from "./errors.js";
import type { Metrics } from "./metrics.js";
import {
  AGENT_MEMORY,
  CALLERS,
  CLOCK,
  CONSENT_ADMIN,
  INTERVIEW_PROVIDER,
  INTERVIEW_REPO,
  METRICS,
  PROFILE,
  TELEMETRY,
} from "./tokens.js";
import { traceOf } from "./tracing.js";

function serializeSubtext(insights: readonly SubtextInsight[] | undefined) {
  return (insights ?? []).map((item) => ({
    axis: item.axis,
    observation: item.observation,
    signal_weight: item.signalWeight,
    confidence: item.confidence,
  }));
}

function serializeVersion(version: ProfileVersion | undefined) {
  if (version === undefined) return null;
  const facts = Array.from(version.facts.values()).map((fact) => ({
    key: fact.key,
    value: fact.value,
    provenance: fact.provenance,
    certainty: fact.certainty,
    visibility: fact.visibility,
    required: specOf(fact.key).required,
    hard: specOf(fact.key).hard,
    updated_at: fact.updatedAt.toISOString(),
  }));
  return {
    id: version.id,
    version: version.version,
    state: version.state,
    approved_at: version.approvedAt?.toISOString() ?? null,
    facts,
  };
}

function readField(body: unknown, name: string): unknown {
  return ownField(body, name);
}

@Controller("v1")
export class ProfileController {
  constructor(
    @Inject(PROFILE) private readonly profiles: ProfileRepository,
    @Inject(INTERVIEW_REPO) private readonly interviews: InterviewRepository,
    @Inject(INTERVIEW_PROVIDER) private readonly ai: InterviewProvider,
    @Inject(CONSENT_ADMIN) private readonly consents: ConsentAdminRepository,
    @Inject(AGENT_MEMORY) private readonly memory: AgentMemoryRepository,
    @Inject(CALLERS) private readonly callers: Callers,
    @Inject(CLOCK) private readonly clock: () => Date,
    @Optional() @Inject(METRICS) private readonly metrics?: Metrics,
    @Optional() @Inject(TELEMETRY) private readonly telemetry?: ProductTelemetryRepository,
  ) {}

  private async caller(request: FastifyRequest): Promise<string> {
    const caller = await this.callers.callerOf(request.headers);
    if (caller === null) throw new ApiError("unauthenticated");
    return caller;
  }

  private async grantedFactScopes(userId: string): Promise<GrantedScopes> {
    const scopes = await this.consents.listForUser(userId);
    const granted = new Set<FactConsentScope>();
    for (const item of scopes) {
      if (item.scope === "dietary_restrictions" && item.granted) {
        granted.add("dietary_restrictions");
      }
    }
    return granted;
  }

  @Get("profile")
  @Header("cache-control", "no-store")
  async getProfile(@Req() request: FastifyRequest) {
    const caller = await this.caller(request);
    const [approved, draft] = await Promise.all([
      this.profiles.approved(caller),
      this.profiles.draft(caller),
    ]);
    const activeFacts = (draft ?? approved)?.facts ?? NO_FACTS;
    return {
      approved: serializeVersion(approved),
      draft: serializeVersion(draft),
      missing_required: missingRequired(activeFacts),
    };
  }

  @Post("profile/draft")
  @HttpCode(200)
  @Header("cache-control", "no-store")
  async openDraft(@Req() request: FastifyRequest) {
    const caller = await this.caller(request);
    const draft = await this.profiles.openDraft(caller);
    return {
      draft: serializeVersion(draft),
      missing_required: missingRequired(draft.facts),
    };
  }

  @Patch("profile/draft/facts")
  @Header("cache-control", "no-store")
  async patchFacts(@Req() request: FastifyRequest, @Body() body: unknown) {
    const caller = await this.caller(request);
    const rawEdits = readField(body, "facts");
    if (!Array.isArray(rawEdits) || rawEdits.length === 0 || rawEdits.length > 30) {
      throw new ApiError("invalid_request", "Provide a non-empty list of fact updates.");
    }

    const draft = await this.profiles.openDraft(caller);
    const granted = await this.grantedFactScopes(caller);
    const now = this.clock();
    let facts: Facts = draft.facts;

    for (const rawEdit of rawEdits) {
      if (!isPlainObject(rawEdit)) {
        throw new ApiError("invalid_request", "Each fact update must be an object.");
      }
      const key = ownField(rawEdit, "key");
      if (typeof key !== "string" || !isFactKey(key)) {
        throw new ApiError("invalid_request", "Unknown profile fact key.");
      }
      if (ownField(rawEdit, "remove") === true) {
        facts = removeFact(facts, key);
        continue;
      }

      const confirm = ownField(rawEdit, "confirm") === true;
      const value = ownField(rawEdit, "value");
      if (confirm) {
        const res = confirmFact(facts, key, now, value, granted);
        if (!res.ok) throw new ApiError("invalid_request", res.problem);
        facts = res.facts;
      } else if (value !== undefined) {
        const res = applyProposals(
          facts,
          [{ key, value, provenance: "explicit", certainty: "high" }],
          now,
          granted,
        );
        if (res.refused.length > 0) {
          const reason = res.refused[0];
          if (reason?.reason === "needs_consent") {
            throw new ApiError("forbidden", "Enable dietary_restrictions consent first.");
          }
          throw new ApiError("invalid_request", reason?.detail ?? "Invalid fact value.");
        }
        facts = res.facts;
      }

      const visibility = ownField(rawEdit, "visibility");
      if (visibility !== undefined) {
        if (
          typeof visibility !== "string" ||
          !(VISIBILITIES as readonly string[]).includes(visibility)
        ) {
          throw new ApiError("invalid_request", "Invalid visibility scope.");
        }
        const visRes = setVisibility(facts, key, visibility as Visibility);
        if (!visRes.ok) throw new ApiError("invalid_request", visRes.problem);
        facts = visRes.facts;
      }
    }

    try {
      await this.profiles.saveDraft(draft.id, facts);
    } catch (error) {
      if (error instanceof ProfileConsentMissing) {
        throw new ApiError("forbidden", "Enable the required privacy consent first.");
      }
      if (error instanceof ProfileVersionLocked) {
        throw new ApiError("conflict", "Draft is locked; open a new draft.");
      }
      throw error;
    }

    const updated = await this.profiles.draft(caller);
    return {
      draft: serializeVersion(updated),
      missing_required: missingRequired(updated?.facts ?? facts),
    };
  }

  @Post("profile/draft/approve")
  @HttpCode(200)
  @Header("cache-control", "no-store")
  async approve(@Req() request: FastifyRequest) {
    const caller = await this.caller(request);
    const draft = await this.profiles.draft(caller);
    if (draft === undefined) {
      throw new ApiError("conflict", "No draft profile to approve.");
    }
    const trace = traceOf(request);
    try {
      const approved = await this.profiles.approve(
        draft.id,
        { type: "user", id: caller },
        trace === undefined ? {} : { traceId: trace.traceId },
      );
      const session = await this.interviews.latestOrCreate(caller, "text");
      await this.interviews.completeSession(session.id, caller);
      const now = this.clock();
      const storedSubtext = await this.memory.listMemories(caller, {
        tier: "subtext",
        limit: 16,
      });
      await this.memory.initializeOrSyncFromProfile(
        caller,
        approved.facts,
        storedSubtext.map((m) => ({
          axis: m.axis as SubtextInsight["axis"],
          signalWeight: m.signalWeight,
          confidence: m.confidence,
        })),
        now,
      );
      return { approved: serializeVersion(approved) };
    } catch (error) {
      if (error instanceof ProfileNotApprovable) {
        throw new ApiError(
          "conflict",
          `Please confirm required profile facts: ${error.missing.join(", ")}`,
        );
      }
      if (error instanceof ProfileVersionLocked) {
        throw new ApiError("conflict", "Draft already superseded.");
      }
      throw error;
    }
  }

  @Post("interview/start")
  @HttpCode(200)
  @Header("cache-control", "no-store")
  async startInterview(@Req() request: FastifyRequest, @Body() body: unknown) {
    const caller = await this.caller(request);
    const rawMode = readField(body, "mode");
    const mode: InterviewMode = rawMode === "voice" ? "voice" : "text";
    const [session, draft] = await Promise.all([
      this.interviews.latestOrCreate(caller, mode),
      this.profiles.openDraft(caller),
    ]);
    let turns = await this.interviews.turns(session.id);
    const reply = await this.ai.startSession(draft.facts, mode);
    if (turns.length === 0) {
      await this.interviews.appendTurn(session.id, "assistant", reply.assistantText, []);
      turns = await this.interviews.turns(session.id);
    }
    return {
      session_id: session.id,
      mode: session.mode,
      turns: turns.map((t) => ({
        id: t.id,
        role: t.role,
        content: t.content,
        proposals: t.proposals,
        created_at: t.createdAt.toISOString(),
      })),
      suggestions: reply.suggestions,
      next_missing_key: reply.nextMissingKey,
      complete: reply.complete,
      missing_required: missingRequired(draft.facts),
    };
  }

  @Post("interview/turn")
  @HttpCode(200)
  @Header("cache-control", "no-store")
  async sendTurn(@Req() request: FastifyRequest, @Body() body: unknown) {
    const caller = await this.caller(request);
    const message = readField(body, "message");
    if (typeof message !== "string" || message.trim().length === 0 || message.length > 2000) {
      throw new ApiError("invalid_request", "Send a message between 1 and 2000 characters.");
    }
    const rawMode = readField(body, "mode");
    const mode: InterviewMode = rawMode === "voice" ? "voice" : "text";
    const now = this.clock();

    const [session, draft, granted] = await Promise.all([
      this.interviews.latestOrCreate(caller, mode),
      this.profiles.openDraft(caller),
      this.grantedFactScopes(caller),
    ]);
    const history = await this.interviews.turns(session.id);
    await this.interviews.appendTurn(session.id, "user", message.trim(), []);

    const aiReply = await this.ai.reply(history, message.trim(), draft.facts);
    const applied = applyProposals(draft.facts, aiReply.proposals, now, granted);
    if (applied.applied.length > 0) {
      try {
        await this.profiles.saveDraft(draft.id, applied.facts);
      } catch (error) {
        if (error instanceof ProfileConsentMissing) {
          throw new ApiError("forbidden", "Enable the required privacy consent first.");
        }
        if (error instanceof ProfileVersionLocked) {
          throw new ApiError("conflict", "Draft is locked; open a new draft.");
        }
        throw error;
      }
    }

    const needsConsentFor = applied.refused.flatMap((r) =>
      r.reason === "needs_consent" && r.detail !== undefined ? [r.detail] : [],
    );

    await this.interviews.appendTurn(
      session.id,
      "assistant",
      aiReply.assistantText,
      aiReply.proposals,
    );

    const subtextInsights = aiReply.subtextInsights ?? [];
    if (subtextInsights.length > 0) {
      await this.memory.appendMemories(
        caller,
        subtextInsights.map((s) => ({
          tier: "subtext" as const,
          axis: s.axis,
          summary: s.observation,
          signalWeight: s.signalWeight,
          confidence: s.confidence,
          sourceType: "interview" as const,
          sourceRef: session.id,
        })),
        now,
      );
      await this.memory.initializeOrSyncFromProfile(caller, applied.facts, subtextInsights, now);
    }

    const missing = missingRequired(applied.facts);
    return {
      session_id: session.id,
      assistant_text: aiReply.assistantText,
      proposals: aiReply.proposals,
      subtext_insights: serializeSubtext(subtextInsights),
      applied_keys: applied.applied,
      needs_consent_for: needsConsentFor,
      suggestions: aiReply.suggestions,
      next_missing_key: aiReply.nextMissingKey,
      complete: missing.length === 0 || aiReply.complete,
      missing_required: missing,
    };
  }

  @Post("interview/voice-session")
  @HttpCode(200)
  @Header("cache-control", "no-store")
  async voiceSession(@Req() request: FastifyRequest) {
    const caller = await this.caller(request);
    const scopes = await this.consents.listForUser(caller);
    const voiceConsent = scopes.find((item) => item.scope === "voice_processing");
    if (voiceConsent !== undefined && !voiceConsent.granted) {
      return {
        supported: false,
        provider: this.ai.name,
        session_token: null,
        ws_url: null,
        model: null,
        fallback_reason:
          "Enable voice_processing consent in Privacy & Data first; switched seamlessly to text interview.",
      };
    }
    const offer = await this.ai.createVoiceSession(caller);
    return {
      supported: offer.supported,
      provider: offer.provider,
      session_token: offer.sessionToken,
      ws_url: offer.wsUrl,
      model: offer.model,
      fallback_reason: offer.fallbackReason,
    };
  }

  @Get("interview/import-prompt")
  @Header("cache-control", "no-store")
  async externalImportPrompt(@Req() request: FastifyRequest) {
    await this.caller(request);
    return buildExternalImportPrompt();
  }

  @Post("interview/import-external")
  @HttpCode(200)
  @Header("cache-control", "no-store")
  async importExternal(@Req() request: FastifyRequest, @Body() body: unknown) {
    const caller = await this.caller(request);
    const rawText = readField(body, "raw_text");
    if (typeof rawText !== "string" || rawText.trim().length === 0 || rawText.length > 16_000) {
      throw new ApiError(
        "invalid_request",
        "Provide raw_text from ChatGPT or Claude (1 to 16,000 characters).",
      );
    }
    const rawSource = readField(body, "source");
    if (
      rawSource !== undefined &&
      rawSource !== "chatgpt" &&
      rawSource !== "claude" &&
      rawSource !== "other"
    ) {
      throw new ApiError("invalid_request", 'source must be "chatgpt", "claude", or "other".');
    }
    const source: "chatgpt" | "claude" | "other" = rawSource ?? "other";

    const parsed = parseExternalPortraitImport(rawText);
    const [draft, granted] = await Promise.all([
      this.profiles.openDraft(caller),
      this.grantedFactScopes(caller),
    ]);
    const now = this.clock();

    const applied = applyProposals(draft.facts, parsed.proposals, now, granted);
    if (applied.applied.length > 0) {
      try {
        await this.profiles.saveDraft(draft.id, applied.facts);
      } catch (error) {
        if (error instanceof ProfileConsentMissing) {
          throw new ApiError("forbidden", "Enable the required privacy consent first.");
        }
        if (error instanceof ProfileVersionLocked) {
          throw new ApiError("conflict", "Draft is locked; open a new draft.");
        }
        throw error;
      }
    }

    const needsConsentFor = applied.refused.flatMap((r) =>
      r.reason === "needs_consent" && r.detail !== undefined ? [r.detail] : [],
    );

    const rawAesthetic = readField(body, "aesthetic") ?? readField(body, "aura");
    const validAuraHint = parseAestheticAuraHint(
      typeof rawAesthetic === "string" ? rawAesthetic : parsed.aestheticHint,
    );
    if (validAuraHint !== null) {
      await this.memory.appendMemories(
        caller,
        [
          {
            tier: "semantic" as const,
            axis: "personal_aura",
            summary: validAuraHint,
            signalWeight: 1,
            confidence: 1,
            sourceType: "byo_ai_import" as const,
          },
        ],
        now,
      );
    }

    const updated = (await this.profiles.draft(caller)) ?? { ...draft, facts: applied.facts };
    if (parsed.subtextInsights.length > 0) {
      await this.memory.appendMemories(
        caller,
        parsed.subtextInsights.map((s) => ({
          tier: "subtext" as const,
          axis: s.axis,
          summary: s.observation,
          signalWeight: s.signalWeight,
          confidence: s.confidence,
          sourceType: "byo_ai_import" as const,
        })),
        now,
      );
    }
    const subtextSignals: SubtextSignal[] = parsed.subtextInsights
      .filter((s) => (LATENT_AXES as readonly string[]).includes(s.axis))
      .map((s) => ({
        axis: s.axis,
        signalWeight: s.signalWeight,
        confidence: s.confidence,
      }));
    const posterior = await this.memory.initializeOrSyncFromProfile(
      caller,
      updated.facts,
      subtextSignals,
      now,
    );
    const personalAura = resolvePersonalAura({
      facts: updated.facts,
      subtext: subtextSignals,
      posterior,
      aestheticHint: validAuraHint,
    });
    const missing = missingRequired(updated.facts);
    const regionVal = updated.facts.get("self.city_region")?.value;
    this.metrics?.observeOnboardingEvent("web_ai_imported");
    void this.telemetry?.record(
      {
        eventName: "web_ai_imported",
        userId: caller,
        region: typeof regionVal === "string" ? regionVal : null,
        channel: "web_json_paste",
        auraId: personalAura,
      },
      now,
    );

    return {
      source,
      draft: serializeVersion(updated),
      imported_keys: applied.applied,
      subtext_insights: serializeSubtext(parsed.subtextInsights),
      personal_aura: personalAura,
      ignored_count: parsed.ignoredCount + applied.refused.length,
      needs_consent_for: needsConsentFor,
      ready_to_approve: missing.length === 0,
      missing_required: missing,
    };
  }
}
