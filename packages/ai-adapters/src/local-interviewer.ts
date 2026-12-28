import type { FactKey, Facts } from "@serendipity/profile";

import { extractFactsFromText, extractSubtextInsights, nextInterviewStep } from "./extract.js";
import type { InterviewMode, InterviewProvider, InterviewReply, InterviewTurn } from "./types.js";

const CJK_RE = /[\u4e00-\u9fff]/;

function shouldUseChinese(
  facts: Facts,
  userMessage?: string,
  history?: readonly InterviewTurn[],
): boolean {
  if (typeof userMessage === "string" && CJK_RE.test(userMessage)) return true;
  const reg = facts.get("self.city_region")?.value;
  if (typeof reg === "string") {
    if (/^(GZ|SH|BJ|SZ|HZ|CD)_/.test(reg)) return true;
    if (reg.startsWith("US_") || reg.startsWith("CA_")) return false;
  }
  const budget: unknown = facts.get("date.budget_per_person")?.value;
  if (
    typeof budget === "object" &&
    budget !== null &&
    "currency" in budget &&
    (budget as { currency?: unknown }).currency === "CNY"
  ) {
    return true;
  }
  if (history?.some((t) => t.role === "user" && CJK_RE.test(t.content))) {
    return true;
  }
  return false;
}

/**
 * Built-in zero-config North America English-first (with seamless Chinese
 * auto-detection) interview provider. Guides the user cleanly through required
 * profile facts and latent Socratic cues without calling external APIs.
 */
export function createLocalInterviewProvider(): InterviewProvider {
  return {
    name: "local-interviewer",

    startSession(facts: Facts, mode: InterviewMode): Promise<InterviewReply> {
      const isZh = shouldUseChinese(facts);
      const step = nextInterviewStep(facts, new Set(), isZh);
      const opening = isZh
        ? mode === "voice"
          ? "你好，我是你的不期 AI 助手。你可以直接对我说话，也可以随时点选下方快捷回答或改用文字。"
          : "你好，我是你的不期 AI 助手。不用写简历式的自我介绍，我们像朋友聊天一样就好。"
        : mode === "voice"
          ? "Hi, I'm your Serendip AI Matchmaker. Feel free to speak naturally, tap a quick suggestion below, or switch to text anytime."
          : "Hi, I'm your Serendip AI Matchmaker. Skip the resume-style bio — let's just chat naturally like friends.";
      return Promise.resolve({
        assistantText: `${opening}\n\n${step.prompt}`,
        proposals: [],
        suggestions: step.suggestions,
        nextMissingKey: step.nextMissingKey,
        complete: step.complete,
      });
    },

    reply(
      history: readonly InterviewTurn[],
      userMessage: string,
      currentFacts: Facts,
    ): Promise<InterviewReply> {
      const isZhInitial = shouldUseChinese(currentFacts, userMessage, history);
      const currentStep = nextInterviewStep(currentFacts, new Set(), isZhInitial);
      const proposals = extractFactsFromText(userMessage, currentStep.nextMissingKey);
      const subtextInsights = extractSubtextInsights(userMessage);
      const proposedRegion = proposals.find((p) => p.key === "self.city_region")?.value;
      const isZh =
        typeof proposedRegion === "string" && /^(GZ|SH|BJ|SZ|HZ|CD)_/.test(proposedRegion)
          ? true
          : typeof proposedRegion === "string" &&
              (proposedRegion.startsWith("US_") || proposedRegion.startsWith("CA_")) &&
              !CJK_RE.test(userMessage)
            ? false
            : isZhInitial;
      const covered = new Set<FactKey>(proposals.map((p) => p.key as FactKey));
      const nextStep = nextInterviewStep(currentFacts, covered, isZh);

      let ack = isZh ? "记下了。" : "Got it.";
      if (proposals.length > 0 && subtextInsights.length > 0) {
        ack = isZh
          ? `好的，已帮你记录 ${String(proposals.length)} 项偏好，并捕捉到 ${String(subtextInsights.length)} 条深层相处信号。`
          : `Noted — captured ${String(proposals.length)} preference${proposals.length === 1 ? "" : "s"} and ${String(subtextInsights.length)} deeper relationship cue${subtextInsights.length === 1 ? "" : "s"}.`;
      } else if (proposals.length > 0) {
        ack = isZh
          ? `好的，已经帮你整理了 ${String(proposals.length)} 项偏好。`
          : `Got it — saved ${String(proposals.length)} preference${proposals.length === 1 ? "" : "s"} to your draft.`;
      } else if (subtextInsights.length > 0) {
        ack = isZh
          ? "谢谢你的坦诚分享，我已经把这份相处潜台词记进你的专属记忆库了。"
          : "Thanks for sharing that — I've added that deeper relationship nuance to your private Soul Mirror memory.";
      } else if (!currentStep.complete) {
        ack = isZh
          ? "我好像没完全听清这一项，你可以参考下面的快捷选项再告诉我一次。"
          : "I didn't quite catch that detail — feel free to pick one of the quick options below or phrase it in your own words.";
        return Promise.resolve({
          assistantText: `${ack}\n\n${currentStep.prompt}`,
          proposals: [],
          subtextInsights: [],
          suggestions: currentStep.suggestions,
          nextMissingKey: currentStep.nextMissingKey,
          complete: false,
        });
      }

      return Promise.resolve({
        assistantText: `${ack}\n\n${nextStep.prompt}`,
        proposals,
        subtextInsights,
        suggestions: nextStep.suggestions,
        nextMissingKey: nextStep.nextMissingKey,
        complete: nextStep.complete,
      });
    },

    createVoiceSession(): Promise<{
      readonly supported: boolean;
      readonly provider: string;
      readonly sessionToken: string | null;
      readonly wsUrl: string | null;
      readonly model: string | null;
      readonly fallbackReason: string | null;
    }> {
      return Promise.resolve({
        supported: false,
        provider: "local-interviewer",
        sessionToken: null,
        wsUrl: null,
        model: null,
        fallbackReason:
          "Realtime voice key is not configured; seamlessly switched to smart text interview mode.",
      });
    },
  };
}
