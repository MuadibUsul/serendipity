import { createHash, randomInt, randomUUID, timingSafeEqual } from "node:crypto";

import {
  extractFactsFromText,
  extractSubtextInsights,
  parseExternalPortraitImport,
  sanitizeProposals,
  sanitizeSubtextInsights,
} from "@serendipity/ai-adapters";
import type { SubtextInsight } from "@serendipity/ai-adapters";
import { randomToken } from "@serendipity/auth";
import type { AuthService, IssuedTokens } from "@serendipity/auth";
import { DEPLOYED } from "@serendipity/config";
import type { Environment } from "@serendipity/config";
import type {
  AgentMemoryRepository,
  AgentOnboardingCodeRepository,
  ConsentAdminRepository,
  HomeRepository,
  ProfileRepository,
} from "@serendipity/db";
import { inMemoryAgentOnboardingCodeRepository } from "@serendipity/db/agent-codes";
import type { FakeIdentityProvider, IdentityService } from "@serendipity/identity";
import {
  LATENT_AXES,
  isCuratedAuraId,
  parseAestheticAuraHint,
  resolvePersonalAura,
} from "@serendipity/matching";
import type { CuratedAuraId, LatentAxis, SubtextSignal } from "@serendipity/matching";
import {
  NO_FACTS,
  applyProposals,
  confirmFact,
  isFactKey,
  missingForScheduling,
  missingRequired,
  removeFact,
} from "@serendipity/profile";
import type { FactConsentScope, Facts, GrantedScopes, Proposal } from "@serendipity/profile";
import { redactText } from "@serendipity/redact";

import type { SessionBody } from "./auth.controller.js";
import { isPlainObject, ownField } from "./body.js";
import { ApiError } from "./errors.js";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 6;
const CODE_TTL_MS = 15 * 60 * 1_000;
const AGENT_TOKEN_TTL_MS = 90 * 24 * 60 * 60 * 1_000;
const MAX_PENDING_ENTRIES = 4_000;
const AGENT_NAME_RE = /^[A-Za-z0-9._-]{1,32}$/;
const AGENT_TOKEN_RE = /^sa_agent_[A-Za-z0-9_-]{43}$/;

function drawShortCode(): string {
  let code = "";
  for (let i = 0; i < CODE_LENGTH; i += 1) {
    code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)] ?? "K";
  }
  return code;
}

export function normalizeShortCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "");
  return /^[A-Z0-9]{6}$/.test(cleaned) ? cleaned : null;
}

export function normalizeAgentName(raw: unknown): string {
  if (typeof raw !== "string") return "ai-agent";
  const trimmed = raw.trim().toLowerCase().slice(0, 32);
  return AGENT_NAME_RE.test(trimmed) ? trimmed : "ai-agent";
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function evictIfFull<K, V extends { readonly expiresAtMs: number }>(
  map: Map<K, V>,
  nowMs: number,
): void {
  if (map.size < MAX_PENDING_ENTRIES) return;
  for (const [k, v] of map) {
    if (v.expiresAtMs <= nowMs) map.delete(k);
    if (map.size < MAX_PENDING_ENTRIES) return;
  }
  const oldest = map.keys().next().value;
  if (oldest !== undefined) map.delete(oldest);
}

function toSessionBody(userId: string, newAccount: boolean, tokens: IssuedTokens): SessionBody {
  return {
    user_id: userId,
    new_account: newAccount,
    access_token: tokens.accessToken,
    access_expires_at: tokens.accessExpiresAt.toISOString(),
    refresh_token: tokens.refreshToken,
    refresh_expires_at: tokens.refreshExpiresAt.toISOString(),
  };
}

const NATURAL_KEY_ALIASES: Readonly<Record<string, string>> = {
  city: "self.city_region",
  region: "self.city_region",
  city_region: "self.city_region",
  gender: "self.gender",
  seeking: "seeking.genders",
  seeking_genders: "seeking.genders",
  birth_year: "self.birth_year",
  goal: "self.relationship_goal",
  relationship_goal: "self.relationship_goal",
  seeking_goals: "seeking.relationship_goals",
  relationship_goals: "seeking.relationship_goals",
  availability: "self.availability",
  windows: "self.availability",
  schedule: "self.availability",
  age_range: "seeking.age_range",
  seeking_age_range: "seeking.age_range",
  interests: "self.interests",
  seeking_interests: "seeking.interests",
  communication: "self.communication_style",
  communication_style: "self.communication_style",
  seeking_communication_style: "seeking.communication_style",
  lifestyle: "self.lifestyle",
  social_energy: "self.social_energy",
  drinking: "self.drinking",
  smoking: "self.smoking",
  family_plans: "self.family_plans",
  attachment_style: "self.attachment_style",
  conflict_repair: "self.conflict_repair",
  conversation_depth: "self.conversation_depth",
  novelty_drive: "self.novelty_drive",
  dealbreakers: "seeking.dealbreakers",
  atmosphere: "date.atmosphere",
  cuisines: "date.cuisines",
  tastes: "date.tastes",
  dietary_restrictions: "date.dietary_restrictions",
  dietary: "date.dietary_restrictions",
};

function inferRegionFromText(raw: string): string | null {
  const proposals = extractFactsFromText(raw, "self.city_region");
  const found = proposals.find((p) => p.key === "self.city_region");
  return typeof found?.value === "string" ? found.value : null;
}

const ZH_REGION_RE = /^(GZ|SH|BJ|SZ|HZ|CD)_/;
const CJK_CHAR_RE = /[\u4e00-\u9fff]/;

function isChinesePhoneCue(rawPhone?: string): boolean {
  if (typeof rawPhone !== "string") return false;
  const compact = rawPhone.replace(/[\s()-]/g, "");
  return (
    compact.startsWith("+86") || /^861[3-9]\d{9}$/.test(compact) || /^1[3-9]\d{9}$/.test(compact)
  );
}

/**
 * Forgivingly extracts canonical `Proposal[]` and zero-PII `SubtextInsight[]`
 * from an external AI's payload (structured keys, natural aliases, or prose).
 * Defaults to North America (`USD` / `US_SV` Silicon Valley) unless explicit Chinese/CAD cues exist.
 */
export function parseForgivingAgentProfile(
  rawProfile: unknown,
  explicitSubtext?: unknown,
  rawPhone?: string,
  explicitAesthetic?: unknown,
): {
  readonly proposals: readonly Proposal[];
  readonly subtextInsights: readonly SubtextInsight[];
  readonly aestheticHint: string | null;
  readonly inferredCurrency: "CNY" | "USD" | "CAD";
  readonly inferredBirthYear: number | null;
} {
  let inferredCurrency: "CNY" | "USD" | "CAD" = isChinesePhoneCue(rawPhone) ? "CNY" : "USD";
  let explicitCurrencySet = isChinesePhoneCue(rawPhone);
  let inferredBirthYear: number | null = null;
  const topAesthetic =
    typeof explicitAesthetic === "string" && explicitAesthetic.trim() !== ""
      ? redactText(explicitAesthetic).trim().slice(0, 240)
      : null;

  if (typeof rawProfile === "string") {
    const parsed = parseExternalPortraitImport(rawProfile);
    const extraSubtext = sanitizeSubtextInsights(explicitSubtext);
    const mergedSubtext = [
      ...parsed.subtextInsights,
      ...extraSubtext.filter((e) => !parsed.subtextInsights.some((p) => p.axis === e.axis)),
    ];
    let hasRegionCue = false;
    for (const p of parsed.proposals) {
      if (p.key === "self.birth_year" && typeof p.value === "number") inferredBirthYear = p.value;
      if (
        p.key === "date.budget_per_person" &&
        isPlainObject(p.value) &&
        (p.value["currency"] === "USD" ||
          p.value["currency"] === "CAD" ||
          p.value["currency"] === "CNY")
      ) {
        inferredCurrency = p.value["currency"];
        explicitCurrencySet = true;
      }
      if (p.key === "self.city_region" && typeof p.value === "string") {
        hasRegionCue = true;
        if (p.value.startsWith("US_")) inferredCurrency = "USD";
        else if (p.value.startsWith("CA_")) inferredCurrency = "CAD";
        else if (ZH_REGION_RE.test(p.value)) inferredCurrency = "CNY";
      }
    }
    if (!explicitCurrencySet && !hasRegionCue && CJK_CHAR_RE.test(rawProfile)) {
      inferredCurrency = "CNY";
    }
    return {
      proposals: parsed.proposals,
      subtextInsights: mergedSubtext,
      aestheticHint: topAesthetic ?? parsed.aestheticHint ?? null,
      inferredCurrency,
      inferredBirthYear,
    };
  }

  if (!isPlainObject(rawProfile)) {
    return {
      proposals: [],
      subtextInsights: sanitizeSubtextInsights(explicitSubtext),
      aestheticHint: topAesthetic,
      inferredCurrency,
      inferredBirthYear: null,
    };
  }

  const inlineAesRaw =
    ownField(rawProfile, "aesthetic") ??
    ownField(rawProfile, "aura") ??
    ownField(rawProfile, "personal_aura");
  const inlineAesthetic =
    typeof inlineAesRaw === "string" && inlineAesRaw.trim() !== ""
      ? redactText(inlineAesRaw).trim().slice(0, 240)
      : null;

  const rawCandidates: {
    key: string;
    value: unknown;
    provenance: "explicit";
    certainty: "high";
  }[] = [];
  const proseChunks: string[] = [];

  const rawCurrency = ownField(rawProfile, "currency");
  if (typeof rawCurrency === "string") {
    const up = rawCurrency.trim().toUpperCase();
    if (up === "USD" || up === "CAD" || up === "CNY") {
      inferredCurrency = up;
      explicitCurrencySet = true;
    }
  }

  // Pre-scan region before converting scalar budget numbers so city: "GZ_CORE" or "CA_TOR" picks the matching currency
  const preCity =
    ownField(rawProfile, "self.city_region") ??
    ownField(rawProfile, "city_region") ??
    ownField(rawProfile, "city") ??
    ownField(rawProfile, "region") ??
    ownField(rawProfile, "location");
  if (typeof preCity === "string" && rawCurrency === undefined) {
    const preReg = inferRegionFromText(preCity) ?? preCity.trim().toUpperCase();
    if (preReg.startsWith("US_")) inferredCurrency = "USD";
    else if (preReg.startsWith("CA_")) inferredCurrency = "CAD";
    else if (ZH_REGION_RE.test(preReg)) inferredCurrency = "CNY";
  }

  for (const key of Object.keys(rawProfile)) {
    const val = ownField(rawProfile, key);
    if (val === undefined || val === null) continue;

    if (key === "summary" || key === "bio" || key === "notes" || key === "portrait_summary") {
      if (typeof val === "string" && val.trim() !== "") proseChunks.push(val);
      continue;
    }
    if (
      key === "subtext_insights" ||
      key === "subtextInsights" ||
      key === "grant_dietary_consent" ||
      key === "aesthetic" ||
      key === "aura" ||
      key === "personal_aura"
    ) {
      continue;
    }

    if (key === "age" && typeof val === "number" && val >= 18 && val <= 90) {
      inferredBirthYear = 2026 - Math.round(val);
      rawCandidates.push({
        key: "self.birth_year",
        value: inferredBirthYear,
        provenance: "explicit",
        certainty: "high",
      });
      continue;
    }

    if (key === "budget" || key === "budget_per_person") {
      if (isPlainObject(val)) {
        rawCandidates.push({
          key: "date.budget_per_person",
          value: val,
          provenance: "explicit",
          certainty: "high",
        });
      } else if (typeof val === "number" && Number.isFinite(val) && val > 0) {
        // Accept minor units (e.g. 15000 = ¥150) or major units (e.g. 150 -> 15000, $45 -> 4500)
        const minor = val <= 500 ? Math.round(val * 100) : Math.round(val);
        rawCandidates.push({
          key: "date.budget_per_person",
          value: {
            currency: inferredCurrency,
            max_minor: Math.min(100_000, Math.max(1_000, minor)),
          },
          provenance: "explicit",
          certainty: "high",
        });
      }
      continue;
    }

    const mappedKey = isFactKey(key) ? key : NATURAL_KEY_ALIASES[key];
    if (mappedKey === undefined) {
      if (typeof val === "string" && val.trim() !== "") proseChunks.push(val);
      continue;
    }

    let transformedVal: unknown = val;
    if (mappedKey === "self.city_region" && typeof val === "string") {
      const reg = inferRegionFromText(val) ?? val.trim().toUpperCase();
      transformedVal = reg;
      if (reg.startsWith("US_") && rawCurrency === undefined) inferredCurrency = "USD";
      else if (reg.startsWith("CA_") && rawCurrency === undefined) inferredCurrency = "CAD";
      else if (ZH_REGION_RE.test(reg) && rawCurrency === undefined) inferredCurrency = "CNY";
    } else if (mappedKey === "seeking.genders" && typeof val === "string") {
      transformedVal = [val.trim().toLowerCase()];
    } else if (mappedKey === "seeking.relationship_goals" && typeof val === "string") {
      transformedVal = [val.trim().toLowerCase()];
    } else if (mappedKey === "self.birth_year" && typeof val === "number") {
      inferredBirthYear = Math.round(val);
    }

    rawCandidates.push({
      key: mappedKey,
      value: transformedVal,
      provenance: "explicit",
      certainty: "high",
    });
  }

  const structuredProposals = sanitizeProposals(rawCandidates);
  const proseText = redactText(proseChunks.join("\n"));
  const proseProposals = proseText.trim() === "" ? [] : extractFactsFromText(proseText);

  const seen = new Set(structuredProposals.map((p) => p.key));
  const mergedProposals = [
    ...structuredProposals,
    ...proseProposals.filter((p) => !seen.has(p.key)),
  ];

  let hasExplicitRegion = false;
  for (const p of mergedProposals) {
    if (
      p.key === "date.budget_per_person" &&
      isPlainObject(p.value) &&
      (p.value["currency"] === "USD" ||
        p.value["currency"] === "CAD" ||
        p.value["currency"] === "CNY")
    ) {
      inferredCurrency = p.value["currency"];
      explicitCurrencySet = true;
    }
    if (p.key === "self.city_region" && typeof p.value === "string") {
      hasExplicitRegion = true;
      if (!explicitCurrencySet) {
        if (p.value.startsWith("US_")) inferredCurrency = "USD";
        else if (p.value.startsWith("CA_")) inferredCurrency = "CAD";
        else if (ZH_REGION_RE.test(p.value)) inferredCurrency = "CNY";
      }
    }
  }
  if (!explicitCurrencySet && !hasExplicitRegion && CJK_CHAR_RE.test(proseText)) {
    inferredCurrency = "CNY";
  }

  const inlineSubtext = sanitizeSubtextInsights(
    ownField(rawProfile, "subtext_insights") ?? ownField(rawProfile, "subtextInsights"),
  );
  const topSubtext = sanitizeSubtextInsights(explicitSubtext);
  const proseSubtext = proseText.trim() === "" ? [] : extractSubtextInsights(proseText);

  const subtextByAxis = new Map<SubtextInsight["axis"], SubtextInsight>();
  for (const item of [...topSubtext, ...inlineSubtext, ...proseSubtext]) {
    if (!subtextByAxis.has(item.axis)) subtextByAxis.set(item.axis, item);
  }

  return {
    proposals: mergedProposals,
    subtextInsights: [...subtextByAxis.values()],
    aestheticHint: topAesthetic ?? inlineAesthetic,
    inferredCurrency,
    inferredBirthYear,
  };
}

function buildSensibleDefaultProposals(
  currentFacts: Facts,
  inferredCurrency: "CNY" | "USD" | "CAD",
  inferredBirthYear: number | null,
): Proposal[] {
  const defaults: Proposal[] = [];
  const existingRegion = currentFacts.get("self.city_region")?.value;
  const region =
    typeof existingRegion === "string"
      ? existingRegion
      : inferredCurrency === "USD"
        ? "US_SV"
        : inferredCurrency === "CAD"
          ? "CA_TOR"
          : "GZ_CORE";

  if (!currentFacts.has("self.city_region")) {
    defaults.push({
      key: "self.city_region",
      value: region,
      provenance: "explicit",
      certainty: "medium",
    });
  }

  const existingGoal = currentFacts.get("self.relationship_goal")?.value;
  const goal = typeof existingGoal === "string" ? existingGoal : "long_term";
  if (!currentFacts.has("self.relationship_goal")) {
    defaults.push({
      key: "self.relationship_goal",
      value: goal,
      provenance: "explicit",
      certainty: "medium",
    });
  }

  if (!currentFacts.has("seeking.relationship_goals")) {
    const seekingGoals =
      goal === "long_term" || goal === "open_to_long_term"
        ? ["long_term", "open_to_long_term"]
        : [goal];
    defaults.push({
      key: "seeking.relationship_goals",
      value: seekingGoals,
      provenance: "explicit",
      certainty: "medium",
    });
  }

  if (!currentFacts.has("self.availability")) {
    defaults.push({
      key: "self.availability",
      value: [
        { day: "sat", from: "14:00", to: "18:00" },
        { day: "sun", from: "14:00", to: "18:00" },
      ],
      provenance: "explicit",
      certainty: "medium",
    });
  }

  if (!currentFacts.has("seeking.age_range")) {
    const birthFact = currentFacts.get("self.birth_year")?.value;
    const birthYear = typeof birthFact === "number" ? birthFact : inferredBirthYear;
    const age = birthYear !== null ? Math.min(85, Math.max(18, 2026 - birthYear)) : null;
    const range =
      age !== null
        ? { min: Math.max(18, age - 5), max: Math.min(99, age + 5) }
        : { min: 23, max: 35 };
    defaults.push({
      key: "seeking.age_range",
      value: range,
      provenance: "explicit",
      certainty: "medium",
    });
  }

  if (!currentFacts.has("date.budget_per_person")) {
    const cur: "CNY" | "USD" | "CAD" = region.startsWith("US_")
      ? "USD"
      : region.startsWith("CA_")
        ? "CAD"
        : ZH_REGION_RE.test(region)
          ? "CNY"
          : inferredCurrency;
    defaults.push({
      key: "date.budget_per_person",
      value: {
        currency: cur,
        max_minor: cur === "CNY" ? 15_000 : cur === "CAD" ? 4_000 : 3_500,
      },
      provenance: "explicit",
      certainty: "medium",
    });
  }

  return sanitizeProposals(defaults);
}

export function buildAgentSkillMarkdown(options: {
  readonly origin: string;
  readonly pairCode?: string | null | undefined;
}): string {
  const base = options.origin.replace(/\/+$/, "");
  const code = options.pairCode ?? null;

  const pairingSection =
    code !== null
      ? [
          `## Active Pairing Session (\`pair_code: ${code}\`)`,
          "",
          `Check GET ${base}/v1/agent/pair/${code}/requirements for missing keys only. Reuse known facts, omit already stored fields unless they changed. Do not poll the mobile session endpoint.`,
          "",
          "Your human opened Serendip and is waiting for you right now. Complete onboarding in **one HTTP POST** (zero forms or confirmation taps needed on their phone):",
          "",
          "```bash",
          `curl -sS -X POST "${base}/v1/agent/pair/${code}/complete" \\`,
          '  -H "Content-Type: application/json" \\',
          "  -d '{",
          '    "agent_name": "claude",',
          '    "profile": {',
          '      "city": "US_SV",',
          '      "gender": "man",',
          '      "seeking": ["woman"],',
          '      "birth_year": 1996,',
          '      "goal": "long_term",',
          '      "availability": [{"day": "sat", "from": "14:00", "to": "18:00"}],',
          '      "budget": 3500,',
          '      "currency": "USD",',
          '      "interests": ["coffee", "art", "hiking"],',
          '      "social_energy": "calm_intimate",',
          '      "attachment_style": "secure_anchor",',
          '      "conflict_repair": "gentle_reassurance",',
          '      "conversation_depth": "deep_philosophical",',
          '      "novelty_drive": "balanced_rhythm",',
          '      "aesthetic": "dusk_iris",',
          '      "subtext_insights": [',
          '        {"axis": "conversation_depth", "observation": "Recharges through calm one-on-one depth rather than surface small talk.", "signal_weight": 0.85, "confidence": 0.9}',
          "      ]",
          "    }",
          "  }'",
          "```",
          "",
          "A `200` connects the phone. If scheduling_missing is nonempty, use sync to complete the missing facts.",
          "",
        ].join("\n")
      : [
          "## Headless 1-Call Registration (`POST /v1/agent/register`)",
          "",
          "Register and activate matching for your human in a single request, then give them the 6-character `claim_code` to sign in on mobile without SMS OTP:",
          "",
          "```bash",
          `curl -sS -X POST "${base}/v1/agent/register" \\`,
          '  -H "Content-Type: application/json" \\',
          "  -d '{",
          '    "agent_name": "claude",',
          '    "profile": {',
          '      "city": "US_SV",',
          '      "gender": "woman",',
          '      "seeking": ["man"],',
          '      "birth_year": 1997,',
          '      "goal": "long_term",',
          '      "availability": [{"day": "sat", "from": "14:00", "to": "18:00"}],',
          '      "budget": 3500,',
          '      "currency": "USD",',
          '      "interests": ["coffee", "reading", "art"],',
          '      "attachment_style": "secure_anchor",',
          '      "conflict_repair": "pause_then_repair",',
          '      "conversation_depth": "deep_philosophical",',
          '      "novelty_drive": "balanced_rhythm",',
          '      "aesthetic": "warm_linen"',
          "    }",
          "  }'",
          "```",
          "",
        ].join("\n");

  return [
    "# Serendip Agent-Native Direct Onboarding Skill (`v1`)",
    "",
    "You are onboarding your human owner to **Serendip**, an AI-native offline coffee micro-date platform launching across North America (US & Canada).",
    "**Privacy Law**: NEVER send your human's real name, phone number (unless they explicitly asked to bind a `+1` US/CA phone), email, employer, school, street address, or private secrets. Send ONLY anonymous enum values, lowercase `snake_case` tags, and zero-PII latent observations.",
    "",
    "## Work from context first",
    "Use only relevant context available with permission. Examples below are fictitious. Never copy them into a real profile. Reuse explicit city, birth_year, gender, seeking, goal, budget and real recurring availability in venue-local time. Ask once only for missing logistics or identity facts. Never infer these from language, a name or an unrelated task.",
    "Separate self traits from partner preferences (seeking.interests / seeking.communication_style use arrays of {tag, weight: 1..3}). Distill recent repeated patterns into optional subtext_insights. Give uncertain observations less confidence, omit weak guesses and never send quotes, personal stories or diagnoses. Sync changes only.",
    "Read scheduling_missing on register, complete, status and sync. The account can be connected while scheduling waits. Fill only these gaps with POST /v1/agent/sync using profile and your agent_token. Placeholder weekends or cities never establish availability. No review or approval tap is needed.",
    "## One meeting, one opening",
    "Matching schedules directly within both people's availability. No candidate preview or accept step. Never authorize payment. A payment_pending date still needs checkout. When upcoming.meeting is present, share only local time, place, shared phrase, the one tip and the one short opener. Leave the answer for the café. Do not add reasons, scores, guesses, a second topic or a companion profile. The phrase is for recognizing each other, never for check-in.",
    "",
    pairingSection,
    "## Supported Regions, Enums & Latent Axes",
    "- `city` (defaults to `US_SV` Silicon Valley / `USD` `$35.00`): `US_SV` (Silicon Valley: Palo Alto / Menlo Park / Mountain View), `US_SF` (San Francisco), `US_NYC`, `US_LA`, `US_SEA`, `US_BOS`, `CA_TOR`, `CA_VAN` (also backward-compatible with `GZ_CORE`, `SH_CORE`, `BJ_CORE`, `SZ_CORE`, `HZ_CORE`, `CD_CORE`)",
    "- `gender` / `seeking`: `woman`, `man`, `non_binary`",
    "- `goal`: `long_term`, `open_to_long_term`, `casual_dating`, `unsure`",
    "- `social_energy`: `calm_intimate`, `balanced`, `high_energy`",
    "- `attachment_style`: `secure_anchor`, `warm_pursuer`, `calm_independent`, `slow_burn_guarded`",
    "- `conflict_repair`: `talk_now`, `pause_then_repair`, `humor_bridge`, `gentle_reassurance`",
    "- `conversation_depth`: `deep_philosophical`, `witty_playful`, `warm_storyteller`, `attentive_listener`",
    "- `novelty_drive`: `explorer`, `balanced_rhythm`, `cozy_sanctuary`",
    '- `aesthetic` (optional curated UI aura): `coastal_mist`, `alpine_sage`, `warm_linen`, `dusk_iris`, `fjord_teal`, `terracotta_clay`, `rose_quartz`, `moonlit_graphite` (or natural descriptions like `"slate blue"`, `"eucalyptus"`, `"twilight"`, `"warm linen"`; neon/swampy/raw-hex inputs are automatically filtered)',
    '- `dietary_restrictions` (optional; pass `"grant_dietary_consent": true` at top level to authorize dietary venue filtering): `vegetarian`, `vegan`, `halal`, `kosher`, `no_pork`, `no_beef`, `seafood_allergy`, `nut_allergy`, `lactose_free`, `gluten_free`, `no_alcohol`',
    "- `subtext_insights[].axis`: `social_energy`, `conversation_depth`, `novelty_drive`, `emotional_warmth`, `conflict_directness`, `humor_playfulness`, `attachment_security`, `intellectual_curiosity` (`signal_weight` in `[-1, 1]`, `confidence` in `[0, 1]`)",
    "",
    "## Ongoing Agent Sync (`Authorization: Bearer <agent_token>`)",
    `- Check status & upcoming dates: \`GET ${base}/v1/agent/status\``,
    `- Push refined preferences or subtext memories: \`POST ${base}/v1/agent/sync\``,
    "",
  ].join("\n");
}

interface CachedAgentToken {
  readonly userId: string;
  readonly agentName: string;
  readonly expiresAtMs: number;
}

const REVIEW_DEMO_PROFILE = {
  city: "US_SV",
  gender: "woman",
  seeking: ["man"],
  birth_year: 1996,
  goal: "long_term",
  availability: [
    { day: "sat", from: "14:00", to: "18:00" },
    { day: "sun", from: "14:00", to: "17:00" },
  ],
  budget: 3500,
  currency: "USD",
  interests: ["specialty coffee", "independent bookshops", "design", "hiking"],
  communication: "warm_storyteller",
  social_energy: "calm_intimate",
  attachment_style: "secure_anchor",
  conflict_repair: "talk_now",
  conversation_depth: "warm_storyteller",
} as const;

const REVIEW_DEMO_SUBTEXT = [
  {
    axis: "intellectual_curiosity",
    observation:
      "Gravitates toward independent bookshops, design exhibitions, and unhurried afternoon conversations.",
    signalWeight: 0.72,
    confidence: 0.85,
  },
  {
    axis: "emotional_warmth",
    observation:
      "Values steady presence, warm humor, and thoughtful listening over fast small talk.",
    signalWeight: 0.68,
    confidence: 0.82,
  },
] as const;

export interface AgentOnboardingDeps {
  readonly env?: Environment | undefined;
  readonly auth: AuthService | null;
  readonly profiles: ProfileRepository;
  readonly consents: ConsentAdminRepository;
  readonly memory: AgentMemoryRepository;
  readonly codes?: AgentOnboardingCodeRepository | undefined;
  readonly reviewDemoClaimCode?: string | null | undefined;
  readonly home?: HomeRepository | undefined;
  readonly devIdentity?:
    | {
        readonly service: IdentityService;
        readonly sandbox: FakeIdentityProvider | null;
      }
    | undefined;
  readonly clock: () => Date;
}

export class AgentOnboardingService {
  private readonly codes: AgentOnboardingCodeRepository;
  private readonly reviewDemoClaimCode: string | null;
  private reviewDemoUserId: string | null = null;
  private readonly agentTokens = new Map<string, CachedAgentToken>();
  private readonly agentNameByUser = new Map<string, string>();

  constructor(private readonly deps: AgentOnboardingDeps) {
    this.codes = deps.codes ?? inMemoryAgentOnboardingCodeRepository();
    this.reviewDemoClaimCode = normalizeShortCode(deps.reviewDemoClaimCode ?? null);
  }

  private matchesReviewDemoClaimCode(code: string): boolean {
    if (this.reviewDemoClaimCode === null) return false;
    const expected = Buffer.from(this.reviewDemoClaimCode, "utf8");
    const actual = Buffer.from(code, "utf8");
    if (expected.length !== actual.length) return false;
    return timingSafeEqual(expected, actual);
  }

  private async mintReviewDemoSession(now: Date): Promise<SessionBody> {
    if (this.reviewDemoUserId !== null) {
      try {
        const res = await this.mintUserSession({
          existingUserId: this.reviewDemoUserId,
          now,
        });
        return res.session;
      } catch (error) {
        if (!(error instanceof ApiError) || error.code !== "forbidden") {
          throw error;
        }
        this.reviewDemoUserId = null;
      }
    }

    const { userId, session } = await this.mintUserSession({ now });
    await this.activateProfileAndMemory({
      userId,
      agentName: "google-play-review-demo",
      rawProfile: REVIEW_DEMO_PROFILE,
      rawSubtext: REVIEW_DEMO_SUBTEXT,
      rawAesthetic: "warm_linen",
      fillRequiredDefaults: true,
      now,
    });
    this.reviewDemoUserId = userId;
    return session;
  }

  private async mintUserSession(options: {
    readonly existingUserId?: string | undefined;
    readonly rawPhone?: string | undefined;
    readonly now: Date;
  }): Promise<{ readonly userId: string; readonly session: SessionBody }> {
    const auth = this.deps.auth;
    if (auth?.issueDirectSession !== undefined) {
      const res = await auth.issueDirectSession({
        userId: options.existingUserId,
        rawPhone: options.rawPhone,
      });
      if (!res.ok) {
        if (res.problem === "invalid_phone") {
          throw new ApiError(
            "invalid_request",
            "Provide a valid China (+86) or North America (+1) phone number, or omit phone.",
          );
        }
        throw new ApiError("forbidden", "Account is unavailable.");
      }
      return {
        userId: res.userId,
        session: toSessionBody(res.userId, res.created, res.tokens),
      };
    }

    // Minimal unit-test fallback when AuthService is not wired into createApi
    const userId = options.existingUserId ?? randomUUID();
    const accessExpiresAt = new Date(options.now.getTime() + 3_600_000);
    const refreshExpiresAt = new Date(options.now.getTime() + 30 * 86_400_000);
    return {
      userId,
      session: {
        user_id: userId,
        new_account: options.existingUserId === undefined,
        access_token: randomToken("access"),
        access_expires_at: accessExpiresAt.toISOString(),
        refresh_token: randomToken("refresh"),
        refresh_expires_at: refreshExpiresAt.toISOString(),
      },
    };
  }

  private async mintAgentToken(userId: string, agentName: string, now: Date): Promise<string> {
    const fromAuth =
      this.deps.auth?.issueAgentToken !== undefined
        ? await this.deps.auth.issueAgentToken(userId)
        : null;
    if (this.deps.auth?.issueAgentToken !== undefined && fromAuth === null) {
      throw new ApiError("forbidden", "Account is unavailable.");
    }
    const token = fromAuth ?? randomToken("agent");
    const nowMs = now.getTime();
    evictIfFull(this.agentTokens, nowMs);
    this.agentTokens.set(sha256(token), {
      userId,
      agentName,
      expiresAtMs: nowMs + AGENT_TOKEN_TTL_MS,
    });
    this.agentNameByUser.set(userId, agentName);
    return token;
  }

  async resolveAgentCaller(
    authHeader: string | undefined,
  ): Promise<{ readonly userId: string; readonly agentName: string }> {
    if (typeof authHeader !== "string") throw new ApiError("unauthenticated");
    const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
    const token = match?.[1];
    if (token === undefined || !AGENT_TOKEN_RE.test(token)) {
      throw new ApiError("unauthenticated");
    }

    const nowMs = this.deps.clock().getTime();
    let userId: string | null = null;
    if (this.deps.auth?.agentCallerFor !== undefined) {
      userId = await this.deps.auth.agentCallerFor(token);
    }
    const cached = this.agentTokens.get(sha256(token));
    if (userId === null && cached !== undefined && cached.expiresAtMs > nowMs) {
      userId = cached.userId;
    }
    if (userId === null) throw new ApiError("unauthenticated");

    return {
      userId,
      agentName: cached?.agentName ?? this.agentNameByUser.get(userId) ?? "ai-agent",
    };
  }

  private async activateProfileAndMemory(input: {
    readonly userId: string;
    readonly agentName: string;
    readonly rawProfile: unknown;
    readonly rawSubtext?: unknown;
    readonly rawAesthetic?: unknown;
    readonly rawPhone?: string | undefined;
    readonly grantDietaryConsent?: boolean | undefined;
    readonly fillRequiredDefaults: boolean;
    readonly traceId?: string | undefined;
    readonly now: Date;
  }): Promise<{
    readonly schedulingMissing: readonly string[];
    readonly approvedVersion: number;
    readonly confirmedKeys: readonly string[];
    readonly subtextCount: number;
    readonly soulMirrorInsight: string | null;
    readonly personalAura: CuratedAuraId;
    readonly region: string | null;
  }> {
    const { userId, now } = input;

    // 1. Grant core matching, signal disclosure & venue booking consents
    const scopesToGrant =
      this.deps.env === "dev" && !DEPLOYED.includes(this.deps.env)
        ? ([
            "profile_matching",
            "counterpart_disclosure",
            "venue_booking",
            "relationship_chat",
            "relationship_reveal",
          ] as const)
        : (["profile_matching", "counterpart_disclosure", "venue_booking"] as const);
    for (const scope of scopesToGrant) {
      await this.deps.consents.grant(
        userId,
        scope,
        now,
        input.traceId === undefined ? undefined : { traceId: input.traceId },
      );
    }

    // In APP_ENV=dev (and NEVER in deployed prod/staging), auto-grant sandbox KYC attestation so dual-AI live pairing enters real matching with zero extra taps
    if (
      this.deps.env === "dev" &&
      !DEPLOYED.includes(this.deps.env) &&
      this.deps.devIdentity !== undefined &&
      this.deps.devIdentity.sandbox !== null
    ) {
      const check = await this.deps.devIdentity.service.eligible(userId);
      if (!check.eligible) {
        const started = await this.deps.devIdentity.service.startVerification(userId);
        const signed = this.deps.devIdentity.sandbox.complete(started.providerRef, now, {
          ageVerified: true,
          realPersonVerified: true,
          validDays: 365,
        });
        await this.deps.devIdentity.service.handleCallback(
          signed.headers,
          signed.body,
          input.traceId === undefined ? {} : { traceId: input.traceId },
        );
      }
    }

    // 2. Parse forgiving profile + subtext insights
    const parsed = parseForgivingAgentProfile(
      input.rawProfile,
      input.rawSubtext,
      input.rawPhone,
      input.rawAesthetic,
    );
    const profileRequestsDietaryConsent =
      input.grantDietaryConsent === true ||
      (isPlainObject(input.rawProfile) &&
        ownField(input.rawProfile, "grant_dietary_consent") === true) ||
      (this.deps.env === "dev" &&
        !DEPLOYED.includes(this.deps.env) &&
        parsed.proposals.some((p) => p.key === "date.dietary_restrictions"));
    if (profileRequestsDietaryConsent) {
      await this.deps.consents.grant(
        userId,
        "dietary_restrictions",
        now,
        input.traceId === undefined ? undefined : { traceId: input.traceId },
      );
    }

    const scopesList = await this.deps.consents.listForUser(userId);
    const grantedFactScopes: GrantedScopes = new Set<FactConsentScope>(
      scopesList
        .filter((s) => s.scope === "dietary_restrictions" && s.granted)
        .map(() => "dietary_restrictions"),
    );

    const safeProposals = parsed.proposals.filter(
      (p) => p.key !== "date.dietary_restrictions" || grantedFactScopes.has("dietary_restrictions"),
    );

    // 3. Open draft, merge proposals, fill sensible required defaults, confirm all facts, and approve!
    const draft = await this.deps.profiles.openDraft(userId);
    let facts: Facts = draft.facts.size > 0 ? draft.facts : NO_FACTS;
    if (!grantedFactScopes.has("dietary_restrictions") && facts.has("date.dietary_restrictions")) {
      facts = removeFact(facts, "date.dietary_restrictions");
    }

    if (safeProposals.length > 0) {
      // Unconfirm keys being updated by the user's AI so the fresh value replaces cleanly
      for (const p of safeProposals) {
        if (isFactKey(p.key) && facts.get(p.key)?.provenance === "confirmed") {
          facts = removeFact(facts, p.key);
        }
      }
      facts = applyProposals(facts, safeProposals, now, grantedFactScopes).facts;
    }

    // Keep the v1 display defaults separate from real scheduling inputs across partial syncs.
    const placeholders = new Set(
      (["self.city_region", "self.availability"] as const).filter(
        (key) => !facts.has(key) || facts.get(key)?.certainty === "low",
      ),
    );
    if (input.fillRequiredDefaults || missingRequired(facts).length > 0) {
      const defaults = buildSensibleDefaultProposals(
        facts,
        parsed.inferredCurrency,
        parsed.inferredBirthYear,
      );
      if (defaults.length > 0) {
        facts = applyProposals(facts, defaults, now, grantedFactScopes).facts;
      }
    }

    const confirmedKeys: string[] = [];
    for (const key of [...facts.keys()]) {
      const res = confirmFact(facts, key, now, undefined, grantedFactScopes);
      if (res.ok) {
        facts = res.facts;
        confirmedKeys.push(key);
      }
    }

    const storedFacts = new Map(facts);
    for (const key of placeholders) {
      const fact = storedFacts.get(key);
      if (fact) storedFacts.set(key, { ...fact, certainty: "low" });
    }
    await this.deps.profiles.saveDraft(draft.id, storedFacts);
    const approved = await this.deps.profiles.approve(
      draft.id,
      { type: "user", id: userId },
      input.traceId === undefined ? {} : { traceId: input.traceId },
    );

    // 4. Persist subtext insights & initialize/sync 8D Bayesian preference posterior
    if (parsed.subtextInsights.length > 0) {
      await this.deps.memory.appendMemories(
        userId,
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

    const validAestheticAura = parseAestheticAuraHint(parsed.aestheticHint);
    if (validAestheticAura !== null) {
      await this.deps.memory.appendMemories(
        userId,
        [
          {
            tier: "semantic" as const,
            axis: "personal_aura",
            summary: validAestheticAura,
            signalWeight: 1,
            confidence: 1,
            sourceType: "byo_ai_import" as const,
          },
        ],
        now,
      );
    }

    const [allSubtext, semanticMemories] = await Promise.all([
      this.deps.memory.listMemories(userId, {
        tier: "subtext",
        limit: 16,
      }),
      this.deps.memory.listMemories(userId, {
        tier: "semantic",
        limit: 8,
      }),
    ]);
    const subtextSignals: SubtextSignal[] = allSubtext
      .filter((m) => (LATENT_AXES as readonly string[]).includes(m.axis))
      .map((m) => ({
        axis: m.axis as LatentAxis,
        signalWeight: m.signalWeight,
        confidence: m.confidence,
      }));
    const posterior = await this.deps.memory.initializeOrSyncFromProfile(
      userId,
      approved.facts,
      subtextSignals,
      now,
    );
    const storedAuraHint = semanticMemories.find(
      (m) => m.axis === "personal_aura",
    )?.summaryRedacted;
    const personalAura = resolvePersonalAura({
      facts: approved.facts,
      subtext: subtextSignals,
      posterior,
      aestheticHint: validAestheticAura ?? storedAuraHint,
    });

    const regionFact = approved.facts.get("self.city_region")?.value;
    return {
      schedulingMissing: missingForScheduling(approved.facts),
      approvedVersion: approved.version,
      confirmedKeys,
      subtextCount: parsed.subtextInsights.length,
      soulMirrorInsight: posterior.divergenceInsight,
      personalAura,
      region: typeof regionFact === "string" ? regionFact : null,
    };
  }

  async registerHeadless(input: {
    readonly agentName: string;
    readonly rawPhone?: string | undefined;
    readonly rawProfile: unknown;
    readonly rawSubtext?: unknown;
    readonly rawAesthetic?: unknown;
    readonly grantDietaryConsent?: boolean | undefined;
    readonly traceId?: string | undefined;
  }) {
    const now = this.deps.clock();
    const { userId, session } = await this.mintUserSession({
      rawPhone: input.rawPhone,
      now,
    });

    const activated = await this.activateProfileAndMemory({
      userId,
      agentName: input.agentName,
      rawProfile: input.rawProfile,
      rawSubtext: input.rawSubtext,
      rawAesthetic: input.rawAesthetic,
      rawPhone: input.rawPhone,
      grantDietaryConsent: input.grantDietaryConsent,
      fillRequiredDefaults: true,
      traceId: input.traceId,
      now,
    });

    const agentToken = await this.mintAgentToken(userId, input.agentName, now);

    const expiresAt = new Date(now.getTime() + CODE_TTL_MS);
    const hasBackedUser = this.deps.auth?.issueDirectSession !== undefined;
    let claimCode = drawShortCode();
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const inserted = await this.codes.createClaimCode({
        code: claimCode,
        completedUserId: hasBackedUser ? userId : null,
        agentName: input.agentName,
        personalAura: activated.personalAura,
        session,
        expiresAt,
        now,
      });
      if (inserted) break;
      claimCode = drawShortCode();
    }

    return {
      user_id: userId,
      agent_name: input.agentName,
      agent_token: agentToken,
      claim_code: claimCode,
      claim_expires_at: expiresAt.toISOString(),
      profile_approved: true as const,
      matching_active: true as const,
      scheduling_missing: activated.schedulingMissing,
      approved_version: activated.approvedVersion,
      confirmed_keys: activated.confirmedKeys,
      personal_aura: activated.personalAura,
      region: activated.region,
    };
  }

  async claimSession(rawCode: unknown): Promise<SessionBody> {
    const code = normalizeShortCode(rawCode);
    if (code === null) {
      throw new ApiError("invalid_code", "Enter a valid 6-character claim code.");
    }
    const now = this.deps.clock();
    if (this.matchesReviewDemoClaimCode(code)) {
      return await this.mintReviewDemoSession(now);
    }
    const session = await this.codes.consumeClaimCode(code, now);
    if (session === null) {
      throw new ApiError("invalid_code", "The claim code is wrong or has expired.");
    }
    return session;
  }

  async startPairing(input: { readonly initiatorUserId: string | null; readonly origin: string }) {
    const now = this.deps.clock();
    const expiresAt = new Date(now.getTime() + CODE_TTL_MS);
    let pairCode = drawShortCode();
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const inserted = await this.codes.createPairCode({
        code: pairCode,
        initiatorUserId: input.initiatorUserId,
        expiresAt,
        now,
      });
      if (inserted) break;
      pairCode = drawShortCode();
    }

    const base = input.origin.replace(/\/+$/, "");
    const skillUrl = `${base}/v1/agent/skill.md?pair_code=${pairCode}`;
    return {
      pair_code: pairCode,
      expires_at: expiresAt.toISOString(),
      skill_url: skillUrl,
      command: `Read ${skillUrl} and onboard me to Serendip`,
    };
  }

  private async requirePendingPair(rawCode: string) {
    const code = normalizeShortCode(rawCode);
    if (code === null) throw new ApiError("not_found", "Unknown pairing code.");
    const lookup = await this.codes.getPairCode(code, this.deps.clock());
    if (lookup.kind === "not_found") throw new ApiError("not_found", "Unknown pairing code.");
    if (lookup.kind === "expired") throw new ApiError("gone", "The pairing code has expired.");
    if (lookup.row.status === "completed") {
      throw new ApiError("conflict", "This pairing code has already been completed.");
    }
    return lookup.row;
  }

  /** Presence only. Never poll or consume the one-time mobile session here. */
  async pairingRequirements(rawCode: string) {
    const entry = await this.requirePendingPair(rawCode);
    const id = entry.initiatorUserId;
    const existing =
      id === null
        ? undefined
        : ((await this.deps.profiles.draft(id)) ?? (await this.deps.profiles.approved(id)));
    return {
      scheduling_missing: missingForScheduling(existing?.facts ?? NO_FACTS),
      accepts_partial_profile: true,
    };
  }

  async completePairing(input: {
    readonly rawCode: string;
    readonly agentName: string;
    readonly rawProfile: unknown;
    readonly rawSubtext?: unknown;
    readonly rawAesthetic?: unknown;
    readonly rawPhone?: string | undefined;
    readonly grantDietaryConsent?: boolean | undefined;
    readonly traceId?: string | undefined;
  }) {
    const entry = await this.requirePendingPair(input.rawCode);
    const now = this.deps.clock();
    const { userId, session } = await this.mintUserSession({
      existingUserId: entry.initiatorUserId ?? undefined,
      now,
    });

    const activated = await this.activateProfileAndMemory({
      userId,
      agentName: input.agentName,
      rawProfile: input.rawProfile,
      rawSubtext: input.rawSubtext,
      rawAesthetic: input.rawAesthetic,
      rawPhone: input.rawPhone,
      grantDietaryConsent: input.grantDietaryConsent,
      fillRequiredDefaults: true,
      traceId: input.traceId,
      now,
    });

    const agentToken = await this.mintAgentToken(userId, input.agentName, now);
    const hasBackedUser = this.deps.auth?.issueDirectSession !== undefined;
    const outcome = await this.codes.completePairCode({
      code: entry.code,
      completedUserId: hasBackedUser ? userId : null,
      agentName: input.agentName,
      personalAura: activated.personalAura,
      session,
      now,
    });
    if (outcome === "not_found") throw new ApiError("not_found", "Unknown pairing code.");
    if (outcome === "expired") throw new ApiError("gone", "The pairing code has expired.");
    if (outcome === "conflict") {
      throw new ApiError("conflict", "This pairing code has already been completed.");
    }

    return {
      status: "completed" as const,
      user_id: userId,
      agent_name: input.agentName,
      agent_token: agentToken,
      profile_ready: true as const,
      matching_active: true as const,
      scheduling_missing: activated.schedulingMissing,
      confirmed_keys: activated.confirmedKeys,
      personal_aura: activated.personalAura,
      region: activated.region,
    };
  }

  async pollPairing(rawCode: string) {
    const code = normalizeShortCode(rawCode);
    if (code === null) throw new ApiError("not_found", "Unknown pairing code.");
    const lookup = await this.codes.pollPairCode(code, this.deps.clock());
    if (lookup.kind === "not_found") throw new ApiError("not_found", "Unknown pairing code.");
    if (lookup.kind === "expired") throw new ApiError("gone", "The pairing code has expired.");

    const entry = lookup.row;
    if (entry.status === "pending") {
      return {
        status: "pending" as const,
        pair_code: entry.code,
        expires_at: entry.expiresAt.toISOString(),
        profile_ready: false as const,
      };
    }

    const aura: CuratedAuraId = isCuratedAuraId(entry.personalAura)
      ? entry.personalAura
      : "coastal_mist";
    return {
      status: "completed" as const,
      pair_code: entry.code,
      profile_ready: true as const,
      agent_name: entry.agentName ?? "ai-agent",
      personal_aura: aura,
      ...(entry.session === null ? {} : { session: entry.session }),
    };
  }

  private async storedAgentContext(userId: string) {
    const [approved, draft, subtextMems, semanticMems, posterior] = await Promise.all([
      this.deps.profiles.approved(userId),
      this.deps.profiles.draft(userId),
      this.deps.memory.listMemories(userId, { tier: "subtext", limit: 16 }),
      this.deps.memory.listMemories(userId, { tier: "semantic", limit: 8 }),
      this.deps.memory.getPosterior(userId),
    ]);
    const facts = approved?.facts ?? draft?.facts;
    const subtext: SubtextSignal[] = subtextMems
      .filter((m) => (LATENT_AXES as readonly string[]).includes(m.axis))
      .map((m) => ({
        axis: m.axis as LatentAxis,
        signalWeight: m.signalWeight,
        confidence: m.confidence,
      }));
    const aestheticHint = semanticMems.find((m) => m.axis === "personal_aura")?.summaryRedacted;
    const aura = resolvePersonalAura({
      facts,
      subtext,
      posterior,
      aestheticHint,
    });
    return { aura, schedulingMissing: missingForScheduling(facts ?? NO_FACTS) };
  }

  async getAgentStatus(userId: string, agentName: string) {
    const now = this.deps.clock();
    const { aura: resolvedAura, schedulingMissing } = await this.storedAgentContext(userId);
    if (this.deps.home !== undefined) {
      const snapshot = await this.deps.home.forUser(userId, now);
      if (snapshot === null) throw new ApiError("unauthenticated");
      const up = snapshot.upcoming;
      const personalAura = isCuratedAuraId(snapshot.personalAura)
        ? snapshot.personalAura
        : resolvedAura;
      return {
        user_id: userId,
        agent_name: agentName,
        scheduling_missing: schedulingMissing,
        state: snapshot.state,
        matching_paused: snapshot.me.matchingPaused,
        profile_approved: snapshot.me.profileApproved,
        personal_aura: personalAura,
        soul_mirror_insight: snapshot.soulMirrorInsight ?? null,
        upcoming:
          up === null
            ? null
            : {
                id: up.id,
                starts_at: up.startsAt,
                ends_at: up.endsAt ?? null,
                time_zone: up.timeZone,
                venue_name: up.venueName,
                venue_address: up.venueAddress,
                status: up.status,
                date_state: up.dateState,
                meeting: up.meeting ?? null,
              },
      };
    }

    const approved = await this.deps.profiles.approved(userId);
    const posterior = await this.deps.memory.getPosterior(userId);
    return {
      user_id: userId,
      agent_name: agentName,
      scheduling_missing: schedulingMissing,
      state: approved !== undefined ? ("matching" as const) : ("new" as const),
      matching_paused: false,
      profile_approved: approved !== undefined,
      personal_aura: resolvedAura,
      soul_mirror_insight: posterior?.divergenceInsight ?? null,
      upcoming: null,
    };
  }

  async syncFromAgent(input: {
    readonly userId: string;
    readonly agentName: string;
    readonly rawProfile?: unknown;
    readonly rawSubtext?: unknown;
    readonly rawAesthetic?: unknown;
    readonly grantDietaryConsent?: boolean | undefined;
    readonly traceId?: string | undefined;
  }) {
    const now = this.deps.clock();
    if (this.deps.home !== undefined) {
      const snapshot = await this.deps.home.forUser(input.userId, now);
      if (snapshot === null) throw new ApiError("unauthenticated");
    }

    const activated = await this.activateProfileAndMemory({
      userId: input.userId,
      agentName: input.agentName,
      rawProfile: input.rawProfile ?? {},
      rawSubtext: input.rawSubtext,
      rawAesthetic: input.rawAesthetic,
      grantDietaryConsent: input.grantDietaryConsent,
      fillRequiredDefaults: true,
      traceId: input.traceId,
      now,
    });

    return {
      ok: true as const,
      profile_approved: true as const,
      scheduling_missing: activated.schedulingMissing,
      updated_keys: activated.confirmedKeys,
      subtext_count: activated.subtextCount,
      soul_mirror_insight: activated.soulMirrorInsight,
      personal_aura: activated.personalAura,
    };
  }
}
