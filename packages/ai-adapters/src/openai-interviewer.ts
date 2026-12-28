import { FACT_KEYS, specOf } from "@serendipity/profile";
import type { FactKey, Facts, Proposal } from "@serendipity/profile";

import {
  extractFactsFromText,
  extractSubtextInsights,
  nextInterviewStep,
  sanitizeProposals,
  sanitizeSubtextInsights,
} from "./extract.js";
import { createLocalInterviewProvider } from "./local-interviewer.js";
import { SUBTEXT_AXES } from "./types.js";
import type {
  InterviewMode,
  InterviewProvider,
  InterviewReply,
  InterviewTurn,
  SubtextInsight,
  VoiceSessionOffer,
} from "./types.js";

export interface OpenAICompatibleOptions {
  readonly apiKey: string;
  readonly baseUrl?: string;
  readonly model?: string;
  readonly realtimeModel?: string;
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
}

const SYSTEM_PROMPT = [
  "You are Serendip's Socratic AI Matchmaker for offline 60-minute public-café micro-dates across North America. Use warm, perceptive projective questions to uncover deeper relationship dynamics (attachment security, conflict repair under stress, conversational depth, and novelty vs. cozy sanctuary rhythm).",
  "LANGUAGE RULE: Speak natural American English by default. Switch to Chinese ONLY if the user writes in Chinese.",
  "PRIVACY RULE: NEVER ask for real names, government IDs, phone numbers, email addresses, employers, schools, or street addresses.",
  "Return a strict JSON object ONLY with the shape:",
  '{"assistant_text":"...", "proposals":[{"key":"...", "value":..., "provenance":"explicit", "certainty":"high"}], "subtext_insights":[{"axis":"...", "observation":"...", "signal_weight":0.7, "confidence":0.85}], "suggestions":["...", "..."]}',
  `Allowed fact keys ONLY: ${FACT_KEYS.map((k) => `${k} (${specOf(k).value.kind})`).join(", ")}.`,
  `Allowed subtext axes ONLY: ${SUBTEXT_AXES.join(", ")}.`,
  "provenance MUST be explicit or inferred (NEVER output confirmed); sensitive key date.dietary_restrictions MUST only be explicit.",
].join("\n");

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * OpenAI-compatible Chat Completions + Realtime interview adapter (supports
 * OpenAI, Qwen/DashScope, DeepSeek, Doubao compatible endpoints). Falls back
 * gracefully to local rule extraction if the upstream LLM fails or times out.
 */
export function createOpenAICompatibleInterviewProvider(
  options: OpenAICompatibleOptions,
): InterviewProvider {
  if (options.apiKey.trim() === "") {
    throw new Error("AI apiKey is required");
  }
  const baseUrl = (options.baseUrl ?? "https://api.openai.com/v1").trim().replace(/\/+$/, "");
  const model = options.model ?? "gpt-4o-mini";
  const realtimeModel = options.realtimeModel ?? "gpt-4o-realtime-preview";
  const timeoutMs = options.timeoutMs ?? 10_000;
  const fetchImpl = options.fetchImpl ?? fetch;
  const fallback = createLocalInterviewProvider();

  return {
    name: "openai-compatible",

    startSession(facts: Facts, mode: InterviewMode): Promise<InterviewReply> {
      return fallback.startSession(facts, mode);
    },

    async reply(
      history: readonly InterviewTurn[],
      userMessage: string,
      currentFacts: Facts,
    ): Promise<InterviewReply> {
      const currentStep = nextInterviewStep(currentFacts);
      const deterministic = extractFactsFromText(userMessage, currentStep.nextMissingKey);
      const summary = Array.from(currentFacts.entries()).map(([key, fact]) => ({
        key,
        provenance: fact.provenance,
        value: fact.value,
      }));

      try {
        const response = await fetchImpl(`${baseUrl}/chat/completions`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
            authorization: `Bearer ${options.apiKey}`,
          },
          body: JSON.stringify({
            model,
            temperature: 0.4,
            max_tokens: 500,
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: SYSTEM_PROMPT },
              {
                role: "system",
                content: `当前已采集事实: ${JSON.stringify(summary)}; 下一个建议引导项: ${currentStep.nextMissingKey ?? "已齐全"}`,
              },
              ...history.slice(-10).map((turn) => ({ role: turn.role, content: turn.content })),
              { role: "user", content: userMessage },
            ],
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });

        if (!response.ok) {
          return await fallback.reply(history, userMessage, currentFacts);
        }

        const data: unknown = await response.json();
        if (!isRecord(data) || !Array.isArray(data["choices"])) {
          return await fallback.reply(history, userMessage, currentFacts);
        }
        const choices: readonly unknown[] = data["choices"];
        const firstChoice = choices[0];
        if (!isRecord(firstChoice) || !isRecord(firstChoice["message"])) {
          return await fallback.reply(history, userMessage, currentFacts);
        }
        const rawContent = firstChoice["message"]["content"];
        if (typeof rawContent !== "string") {
          return await fallback.reply(history, userMessage, currentFacts);
        }

        const parsed: unknown = JSON.parse(rawContent);
        if (!isRecord(parsed) || typeof parsed["assistant_text"] !== "string") {
          return await fallback.reply(history, userMessage, currentFacts);
        }

        const modelProposals = sanitizeProposals(parsed["proposals"]);
        const merged = mergeProposals(modelProposals, deterministic);
        const modelSubtext = sanitizeSubtextInsights(
          parsed["subtext_insights"] ?? parsed["subtextInsights"],
        );
        const deterministicSubtext = extractSubtextInsights(userMessage);
        const subtextInsights = mergeSubtext(modelSubtext, deterministicSubtext);
        const covered = new Set<FactKey>(merged.map((p) => p.key as FactKey));
        const nextStep = nextInterviewStep(currentFacts, covered);

        const rawSuggestions = parsed["suggestions"];
        const suggestions =
          Array.isArray(rawSuggestions) &&
          rawSuggestions.every((item): item is string => typeof item === "string")
            ? rawSuggestions.slice(0, 4)
            : nextStep.suggestions;

        return {
          assistantText: parsed["assistant_text"],
          proposals: merged,
          subtextInsights,
          suggestions,
          nextMissingKey: nextStep.nextMissingKey,
          complete: nextStep.complete,
        };
      } catch {
        return fallback.reply(history, userMessage, currentFacts);
      }
    },

    async createVoiceSession(userId: string): Promise<VoiceSessionOffer> {
      try {
        const response = await fetchImpl(`${baseUrl}/realtime/sessions`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
            authorization: `Bearer ${options.apiKey}`,
          },
          body: JSON.stringify({
            model: realtimeModel,
            voice: "alloy",
            instructions:
              "你是「不期 Serendipity」温柔中文语音访谈员，只询问约会偏好，不询问实名隐私。",
            metadata: { user_id: userId },
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!response.ok) {
          return {
            supported: false,
            provider: "openai-realtime",
            sessionToken: null,
            wsUrl: null,
            model: realtimeModel,
            fallbackReason: `实时语音暂不可用（${String(response.status)}），已切换到文字访谈。`,
          };
        }
        const data: unknown = await response.json();
        const secret =
          isRecord(data) && isRecord(data["client_secret"]) ? data["client_secret"]["value"] : null;
        if (typeof secret !== "string" || secret === "") {
          return {
            supported: false,
            provider: "openai-realtime",
            sessionToken: null,
            wsUrl: null,
            model: realtimeModel,
            fallbackReason: "实时语音凭证未返回，已切换到文字访谈。",
          };
        }
        return {
          supported: true,
          provider: "openai-realtime",
          sessionToken: secret,
          wsUrl: `${baseUrl.replace(/^http/, "ws")}/realtime?model=${encodeURIComponent(realtimeModel)}`,
          model: realtimeModel,
          fallbackReason: null,
        };
      } catch {
        return {
          supported: false,
          provider: "openai-realtime",
          sessionToken: null,
          wsUrl: null,
          model: realtimeModel,
          fallbackReason: "实时语音连接超时，已切换到文字访谈。",
        };
      }
    },
  };
}

function mergeProposals(primary: readonly Proposal[], extra: readonly Proposal[]): Proposal[] {
  const out = [...primary];
  const seen = new Set(primary.map((p) => p.key));
  for (const proposal of extra) {
    if (!seen.has(proposal.key)) {
      seen.add(proposal.key);
      out.push(proposal);
    }
  }
  return out;
}

function mergeSubtext(
  primary: readonly SubtextInsight[],
  extra: readonly SubtextInsight[],
): SubtextInsight[] {
  const out = [...primary];
  const seen = new Set(primary.map((s) => s.axis));
  for (const item of extra) {
    if (!seen.has(item.axis)) {
      seen.add(item.axis);
      out.push(item);
    }
  }
  return out;
}
