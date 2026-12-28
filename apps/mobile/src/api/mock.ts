/**
 * Full-journey stateful on-device sandbox for `services/api`, with fictional data
 * only. Keeps initial defaults compatible with existing shell tests while
 * supporting every end-to-end commercial flow offline.
 */
import { PRE_CONNECT_AURA, sanitizeCuratedAuraId } from "@serendipity/ui";
import type { AuraId, CuratedAuraId } from "@serendipity/ui";

import type { Session } from "../shell/state";
import type {
  AgentClaimResult,
  AgentPairPollResult,
  AgentPairStart,
  Api,
  ChatMessageItem,
  ConsentItem,
  ContactCard,
  ContactSwapView,
  DateStageView,
  DeckSettingsView,
  DeletionReceiptView,
  ExternalAiSource,
  ExternalImportPrompt,
  ExternalImportResult,
  FactPatch,
  FeedbackResult,
  FeedbackSubmission,
  HomeState,
  InterviewMode,
  InterviewTurn,
  Me,
  MeetingBrief,
  PendingFeedback,
  ProfileFactItem,
  ProfileOverview,
  Relationship,
  RevealCard,
  RevealDeckView,
  SafetyReportSummary,
  SubtextInsight,
  UpcomingDate,
} from "./types";

function isValidMockPhone(raw: string): boolean {
  const digits = raw.trim().replace(/[\s()-]/g, "");
  if (/^(?:\+86|0086|86)?1\d{10}$/.test(digits)) return true;
  if (/^(?:\+1|1)?[2-9]\d{2}[2-9]\d{6}$/.test(digits)) return true;
  return false;
}
const CODE = /^\d{6}$/;

export const MOCK_CODE = "000000";

const MOCK_MEETING: MeetingBrief = {
  role: "ask",
  call: "Excuse me—is this table forty-two?",
  reply: "Always. Don't panic.",
  nod: "Hitchhiker's Guide",
  phrase: "Excuse me—is this table forty-two? — Always. Don't panic.",
  tip: "Linger near the front shelves and ask with an easy smile.",
  opener: "A book you picked up for its cover?",
};

const DATE: UpcomingDate = {
  id: "date-demo-1",
  startsAt: "2026-11-21T23:00:00Z",
  endsAt: "2026-11-22T00:00:00Z",
  timeZone: "America/Los_Angeles",
  venueName: "Kepler's Books & Literary Café",
  venueAddress: "Menlo Park · 1010 El Camino Real",
  venueCategory: "bookstore_cafe",
  venueNeighborhood: "Menlo Park",
  isPublicSpace: true,
  safetyBadge: "Verified Public Venue",
  safeHoursVerified: true,
  meeting: MOCK_MEETING,
  pairedAura: "warm_linen",
  packageName: "Pour-Over & Pastry for Two",
  amountMinor: 1_800,
  currency: "USD",
  cancelRule: "Full refund when cancelled at least 24 hours ahead.",
};

const INITIAL_RELATIONSHIP: Relationship = {
  id: "rel-demo-1",
  sharedName: "Maya",
  metOn: "2026-11-08",
  chatOpen: true,
  canSend: true,
  dateId: "date-past-1",
};

const REQUIRED_KEYS = [
  "self.city_region",
  "self.relationship_goal",
  "self.availability",
  "seeking.age_range",
  "seeking.relationship_goals",
  "date.budget_per_person",
] as const;

const CONSENT_DEFAULTS: readonly {
  readonly scope: string;
  readonly description: string;
  readonly granted: boolean;
}[] = [
  {
    scope: "profile_matching",
    description: "Use preferences for bilateral matching",
    granted: true,
  },
  {
    scope: "a2a_signal_disclosure",
    description: "Share coarse compatibility signals between AI agents",
    granted: true,
  },
  {
    scope: "venue_booking",
    description: "Reserve tables & generate venue check-in passes",
    granted: true,
  },
  {
    scope: "relationship_chat",
    description: "Enable private notes after a mutual yes",
    granted: true,
  },
  {
    scope: "relationship_reveal",
    description: "Enable daily preference card reveals after a mutual yes",
    granted: true,
  },
  {
    scope: "dietary_restrictions",
    description: "Filter incompatible venues using dietary needs",
    granted: false,
  },
  {
    scope: "visual_matching",
    description: "Optional visual style analysis (currently off)",
    granted: false,
  },
];

const CARD_POOL: Readonly<Record<string, readonly string[]>> = {
  "self.interests": ["Pour-over coffee", "35mm film", "Weekend museum walks", "Indie bookshops"],
  "self.lifestyle": ["Morning person", "Quiet corner tables", "Sunday farmers markets"],
  "date.cuisines": ["Artisanal coffee & pastry", "Japanese izakaya", "Mediterranean small plates"],
  "date.atmosphere": ["Quiet bookshop cafe", "Warm neighborhood bistro"],
  "date.dietary_restrictions": ["Alcohol-free friendly"],
};

export interface MockOptions {
  readonly state?: HomeState;
  readonly verification?: Me["verification"];
  readonly latencyMs?: number;
  readonly failHome?: boolean;
  readonly personalAura?: AuraId;
  readonly pairedAura?: CuratedAuraId | null;
  readonly schedulingMissing?: readonly string[];
  readonly meetingRole?: "ask" | "reply";
}

export function createMockApi(options: MockOptions = {}): Api {
  const explicitAppEnv =
    typeof process !== "undefined" ? process.env.EXPO_PUBLIC_APP_ENV?.trim().toLowerCase() : "";
  if (explicitAppEnv === "production" || explicitAppEnv === "prod") {
    throw new Error("Mock API is disabled in production builds.");
  }
  let state: HomeState = options.state ?? "new";
  let me: Me = {
    verification: options.verification ?? "not_started",
    matchingPaused: state === "in_relationship",
    profileApproved: state !== "new",
  };
  const configuredPairedAura: CuratedAuraId | null =
    options.pairedAura !== undefined ? options.pairedAura : (DATE.pairedAura ?? "warm_linen");
  const configuredMeeting: MeetingBrief =
    options.meetingRole === "reply"
      ? {
          ...MOCK_MEETING,
          role: "reply",
          tip: "Arrive a few minutes early, claim a quiet table near the shelves, and listen for their question.",
        }
      : MOCK_MEETING;
  const initialDate: UpcomingDate = {
    ...DATE,
    meeting: configuredMeeting,
    ...(configuredPairedAura !== null ? { pairedAura: configuredPairedAura } : {}),
  };
  let upcoming: UpcomingDate | null = state === "booked" ? initialDate : null;
  let pendingFeedback: PendingFeedback | null = null;
  let relationships: Relationship[] = state === "in_relationship" ? [INITIAL_RELATIONSHIP] : [];
  let soulMirrorInsight: string | null =
    state === "matching" || state === "booked"
      ? "You tend to think you want high-energy banter, yet you recharge most around calm, attentive listeners."
      : null;
  let aestheticHint: string | null = null;

  let dateStage: DateStageView = {
    dateId: DATE.id,
    invitationStatus: "confirmed",
    answerBy: null,
    endsAt: DATE.endsAt ?? null,
    dateState: "CONFIRMED",
    paidBookingEnabled: false,
    orderState: null,
    myCheckedIn: false,
    bothCheckedIn: false,
    revealed: false,
    checkinCode: "520131",
    safeHoursVerified: true,
    meeting: configuredMeeting,
    pairedAura: configuredPairedAura,
    venueCategory: "bookstore_cafe",
    venueNeighborhood: DATE.venueNeighborhood ?? null,
    safetyBadge: DATE.safetyBadge ?? null,
    isPublicSpace: true,
  };

  let draftFacts: ProfileFactItem[] =
    state === "new"
      ? []
      : [
          {
            key: "self.city_region",
            value: "US_SV",
            provenance: "confirmed",
            certainty: "high",
            visibility: "matching",
            required: true,
            hard: true,
          },
          {
            key: "self.relationship_goal",
            value: "long_term",
            provenance: "confirmed",
            certainty: "high",
            visibility: "matching",
            required: true,
            hard: true,
          },
          {
            key: "self.availability",
            value: [{ day: "sat", from: "14:00", to: "18:00" }],
            provenance: "confirmed",
            certainty: "high",
            visibility: "matching",
            required: true,
            hard: true,
          },
          {
            key: "seeking.age_range",
            value: { min: 25, max: 33 },
            provenance: "confirmed",
            certainty: "high",
            visibility: "matching",
            required: true,
            hard: true,
          },
          {
            key: "seeking.relationship_goals",
            value: ["long_term", "open_to_long_term"],
            provenance: "confirmed",
            certainty: "high",
            visibility: "matching",
            required: true,
            hard: true,
          },
          {
            key: "date.budget_per_person",
            value: { currency: "USD", max_minor: 3_500 },
            provenance: "confirmed",
            certainty: "high",
            visibility: "matching",
            required: true,
            hard: true,
          },
        ];
  let approvedFacts: ProfileFactItem[] = state === "new" ? [] : [...draftFacts];

  const interviewTurns: InterviewTurn[] = [];
  const consents: ConsentItem[] = CONSENT_DEFAULTS.map((item) => ({
    scope: item.scope,
    version: 1,
    description: item.description,
    granted: item.granted,
    grantedAt: item.granted ? "2026-11-01T08:00:00Z" : null,
  }));

  const messagesByRel = new Map<string, ChatMessageItem[]>([
    [
      INITIAL_RELATIONSHIP.id,
      [
        {
          id: "msg-1",
          mine: false,
          body: "So glad we met at the bookshop today—talking about film and architecture flew right by.",
          sentAt: "2026-11-08T09:30:00Z",
        },
        {
          id: "msg-2",
          mine: true,
          body: "Same here! The pour-over was great—let's check out that gallery exhibit next weekend.",
          sentAt: "2026-11-08T09:34:00Z",
        },
      ],
    ],
  ]);

  const seenCardsByRel = new Map<string, RevealCard[]>();
  const contactByRel = new Map<string, { mine: ContactCard | null; theirs: ContactCard | null }>([
    [
      INITIAL_RELATIONSHIP.id,
      { mine: null, theirs: { kind: "other", value: "Instagram: @maya_nyc" } },
    ],
  ]);
  const reports: SafetyReportSummary[] = [];
  let deckSettings: DeckSettingsView = { excluded: [], included: ["date.cuisines"] };
  let deletion: DeletionReceiptView | null = null;
  const pairStates = new Map<
    string,
    { status: "pending" | "completed"; session: Session | null; agentName: string }
  >();

  const wait = <T>(value: T) =>
    new Promise<T>((resolve) => {
      setTimeout(() => {
        resolve(value);
      }, options.latencyMs ?? 0);
    });
  const session = (phone: string): Session => ({ userId: `mock-${phone.slice(-4)}` });

  const missingOf = (facts: readonly ProfileFactItem[]) =>
    REQUIRED_KEYS.filter((k) => facts.find((f) => f.key === k)?.provenance !== "confirmed");

  const upsertFact = (key: string, value: unknown, confirm = false) => {
    const existing = draftFacts.find((f) => f.key === key);
    const updated: ProfileFactItem = {
      key,
      value,
      provenance: confirm
        ? "confirmed"
        : existing?.provenance === "confirmed"
          ? "confirmed"
          : "explicit",
      certainty: "high",
      visibility:
        existing?.visibility ?? (key === "date.dietary_restrictions" ? "private" : "matching"),
      required: (REQUIRED_KEYS as readonly string[]).includes(key),
      hard: (REQUIRED_KEYS as readonly string[]).includes(key) || key === "seeking.dealbreakers",
    };
    draftFacts = [...draftFacts.filter((f) => f.key !== key), updated];
  };

  const applyMockUtterance = (text: string): string[] => {
    const applied: string[] = [];
    if (/广州|天河|越秀|guangzhou/i.test(text)) {
      upsertFact("self.city_region", "GZ_CORE");
      applied.push("self.city_region");
    } else if (/上海|静安|徐汇|shanghai/i.test(text)) {
      upsertFact("self.city_region", "SH_CORE");
      applied.push("self.city_region");
    } else if (/北京|朝阳|海淀|beijing/i.test(text)) {
      upsertFact("self.city_region", "BJ_CORE");
      applied.push("self.city_region");
    } else if (/深圳|南山|福田|shenzhen/i.test(text)) {
      upsertFact("self.city_region", "SZ_CORE");
      applied.push("self.city_region");
    } else if (
      /硅谷|帕洛阿尔托|山景城|斯坦福|silicon valley|palo alto|menlo park|stanford|mountain view|sunnyvale|cupertino|san jose|\bsv\b/i.test(
        text,
      )
    ) {
      upsertFact("self.city_region", "US_SV");
      applied.push("self.city_region");
    } else if (/纽约|new york|nyc|manhattan/i.test(text)) {
      upsertFact("self.city_region", "US_NYC");
      applied.push("self.city_region");
    } else if (/旧金山|湾区|san francisco|\bsf\b/i.test(text)) {
      upsertFact("self.city_region", "US_SF");
      applied.push("self.city_region");
    } else if (/多伦多|toronto/i.test(text)) {
      upsertFact("self.city_region", "CA_TOR");
      applied.push("self.city_region");
    } else if (/温哥华|vancouver/i.test(text)) {
      upsertFact("self.city_region", "CA_VAN");
      applied.push("self.city_region");
    }
    if (/长期|认真|结婚|long[- ]?term|serious/i.test(text)) {
      upsertFact("self.relationship_goal", "long_term");
      upsertFact("seeking.relationship_goals", ["long_term", "open_to_long_term"]);
      applied.push("self.relationship_goal", "seeking.relationship_goals");
    } else if (/开放|顺其自然|轻松|open|casual/i.test(text)) {
      upsertFact("self.relationship_goal", "open_to_long_term");
      upsertFact("seeking.relationship_goals", ["long_term", "open_to_long_term", "casual_dating"]);
      applied.push("self.relationship_goal", "seeking.relationship_goals");
    }
    if (/周末|周六|周日|工作日|晚上|下午|weekend|saturday|sunday|afternoon|evening/i.test(text)) {
      upsertFact("self.availability", [{ day: "sat", from: "14:00", to: "18:00" }]);
      applied.push("self.availability");
    }
    const age = /(\d{2})\s*(?:[-~～到至]|to)\s*(\d{2})/i.exec(text);
    if (age !== null) {
      upsertFact("seeking.age_range", { min: Number(age[1]), max: Number(age[2]) });
      applied.push("seeking.age_range");
    }
    const usdBudget = /\$\s*(\d{2,3})|(\d{2,3})\s*usd/i.exec(text);
    const cadBudget = /ca\$\s*(\d{2,3})|(\d{2,3})\s*cad/i.exec(text);
    const cnyBudget = /(\d{2,4})\s*(?:元|块|以内|左右|cny|rmb)/i.exec(text);
    if (cadBudget !== null) {
      const amount = Number(cadBudget[1] ?? cadBudget[2]);
      upsertFact("date.budget_per_person", { currency: "CAD", max_minor: amount * 100 });
      applied.push("date.budget_per_person");
    } else if (usdBudget !== null) {
      const amount = Number(usdBudget[1] ?? usdBudget[2]);
      upsertFact("date.budget_per_person", { currency: "USD", max_minor: amount * 100 });
      applied.push("date.budget_per_person");
    } else if (cnyBudget !== null) {
      upsertFact("date.budget_per_person", {
        currency: "CNY",
        max_minor: Number(cnyBudget[1]) * 100,
      });
      applied.push("date.budget_per_person");
    }
    if (/咖啡|看展|日料|粤菜|清淡|安静|coffee|museum|bookstore|quiet/i.test(text)) {
      upsertFact("self.interests", ["coffee", "art"]);
      upsertFact("date.cuisines", [
        { tag: "cantonese", weight: 2 },
        { tag: "japanese", weight: 2 },
      ]);
      applied.push("self.interests", "date.cuisines");
    }
    if (/慢热|观察|边界|slow[- ]?burn/i.test(text)) {
      upsertFact("self.attachment_style", "slow_burn_guarded");
      applied.push("self.attachment_style");
    } else if (/留白|独立|空间|independent/i.test(text)) {
      upsertFact("self.attachment_style", "calm_independent");
      applied.push("self.attachment_style");
    } else if (/笃定|松弛|安全感|secure/i.test(text)) {
      upsertFact("self.attachment_style", "secure_anchor");
      applied.push("self.attachment_style");
    }
    if (/先冷静|冷静再|消化一下|pause/i.test(text)) {
      upsertFact("self.conflict_repair", "pause_then_repair");
      applied.push("self.conflict_repair");
    } else if (/当面聊开|直接沟通|talk now/i.test(text)) {
      upsertFact("self.conflict_repair", "talk_now");
      applied.push("self.conflict_repair");
    } else if (/幽默|打圆场|humor/i.test(text)) {
      upsertFact("self.conflict_repair", "humor_bridge");
      applied.push("self.conflict_repair");
    }
    if (/深度|思想|电影|哲学|deep/i.test(text)) {
      upsertFact("self.conversation_depth", "deep_philosophical");
      applied.push("self.conversation_depth");
    } else if (/倾听|安静听|listener/i.test(text)) {
      upsertFact("self.conversation_depth", "attentive_listener");
      applied.push("self.conversation_depth");
    } else if (/接梗|风趣|轻松聊|witty/i.test(text)) {
      upsertFact("self.conversation_depth", "witty_playful");
      applied.push("self.conversation_depth");
    }
    if (/探索|新店|新鲜|explorer/i.test(text)) {
      upsertFact("self.novelty_drive", "explorer");
      applied.push("self.novelty_drive");
    } else if (/熟悉|老地方|安心角落|cozy/i.test(text)) {
      upsertFact("self.novelty_drive", "cozy_sanctuary");
      applied.push("self.novelty_drive");
    }
    return applied;
  };

  const deriveMockSubtext = (keys: readonly string[]): SubtextInsight[] => {
    const out: SubtextInsight[] = [];
    if (
      keys.includes("self.attachment_style") ||
      keys.includes("self.conflict_repair") ||
      keys.includes("self.conversation_depth") ||
      keys.includes("self.novelty_drive")
    ) {
      out.push({
        axis: "emotional_safety",
        observation:
          "You value unhurried space and grounded reassurance far more than rapid-fire small talk.",
        signalWeight: 0.72,
        confidence: 0.86,
      });
    }
    if (keys.includes("self.interests") || keys.includes("date.atmosphere")) {
      out.push({
        axis: "conversation_depth",
        observation:
          "Quiet bookshops and neighborhood cafes help you drop social armor and connect naturally.",
        signalWeight: 0.65,
        confidence: 0.81,
      });
    }
    return out;
  };

  const nextQuestion = (): { key: string | null; prompt: string; suggestions: string[] } => {
    const has = (k: string) => draftFacts.some((f) => f.key === k);
    if (!has("self.city_region")) {
      return {
        key: "self.city_region",
        prompt: "First, which city or metro area are you usually around?",
        suggestions: ["Silicon Valley", "San Francisco", "New York City", "Toronto"],
      };
    }
    if (!has("self.relationship_goal")) {
      return {
        key: "self.relationship_goal",
        prompt: "What kind of relationship pace are you hoping for right now?",
        suggestions: ["Looking for something long-term", "Open to long-term, starting easy"],
      };
    }
    if (!has("self.availability")) {
      return {
        key: "self.availability",
        prompt: "When during the week is easiest to step out for an hour of coffee?",
        suggestions: ["Saturday or Sunday afternoon", "Weekday early evenings"],
      };
    }
    if (!has("seeking.age_range")) {
      return {
        key: "seeking.age_range",
        prompt: "What age range feels right for the person you meet?",
        suggestions: ["25 to 33", "28 to 36"],
      };
    }
    if (!has("date.budget_per_person")) {
      return {
        key: "date.budget_per_person",
        prompt: "First dates split the bill evenly—what per-person budget feels effortless?",
        suggestions: ["Around $25", "Around $45"],
      };
    }
    return {
      key: null,
      prompt:
        "Your core preferences are ready! One last optional thought: after a long week, what kind of company feels genuinely recharging rather than draining?",
      suggestions: [
        "Quiet coffee shop, unhurried deep conversation",
        "Pause, reflect, and reconnect gently",
      ],
    };
  };

  const resolveMockCuratedAura = (): CuratedAuraId => {
    const hinted = sanitizeCuratedAuraId(aestheticHint, null);
    if (hinted !== null) return hinted;
    const factsPool = approvedFacts.length > 0 ? approvedFacts : draftFacts;
    const findStr = (k: string): string | null => {
      const v = factsPool.find((f) => f.key === k)?.value;
      return typeof v === "string" ? v : null;
    };
    const atmoHint = sanitizeCuratedAuraId(findStr("date.atmosphere"), null);
    if (atmoHint !== null) return atmoHint;
    const attachment = findStr("self.attachment_style");
    if (attachment === "warm_pursuer") return "warm_linen";
    if (attachment === "calm_independent") return "alpine_sage";
    if (attachment === "slow_burn_guarded") return "dusk_iris";
    const depth = findStr("self.conversation_depth");
    if (depth === "witty_playful") return "terracotta_clay";
    const energy = findStr("self.social_energy");
    if (energy === "calm_intimate") return "fjord_teal";
    return "coastal_mist";
  };

  const resolveMockPersonalAura = (): AuraId => {
    if (options.personalAura !== undefined) return options.personalAura;
    if (state === "new" && me.profileApproved !== true && approvedFacts.length === 0) {
      return PRE_CONNECT_AURA;
    }
    return resolveMockCuratedAura();
  };

  const buildProfileOverview = (): ProfileOverview => ({
    approved:
      approvedFacts.length > 0
        ? {
            id: "ver-approved",
            version: 1,
            state: "approved",
            approvedAt: "2026-11-10T08:00:00Z",
            facts: approvedFacts,
          }
        : null,
    draft: {
      id: "ver-draft",
      version: approvedFacts.length > 0 ? 2 : 1,
      state: "draft",
      approvedAt: null,
      facts: draftFacts,
    },
    missingRequired: missingOf(draftFacts),
  });

  return {
    requestCode: (phone) =>
      wait(isValidMockPhone(phone) ? { ok: true } : { ok: false, problem: "invalid_phone" }),
    signIn: (phone, code) => {
      if (!isValidMockPhone(phone)) return wait({ ok: false, problem: "invalid_phone" });
      if (!CODE.test(code) || code !== MOCK_CODE)
        return wait({ ok: false, problem: "invalid_code" });
      return wait({ ok: true, session: session(phone) });
    },
    startAgentPair: (existingSession): Promise<AgentPairStart> => {
      const pairCode = "K9M4X2";
      pairStates.set(pairCode, {
        status: "pending",
        session: existingSession ?? null,
        agentName: "claude",
      });
      return wait({
        pairCode,
        expiresAt: "2026-12-31T23:59:59Z",
        command: `Read https://api.meetserendip.com/v1/agent/skill.md?pair_code=${pairCode} and onboard me to Serendip`,
      });
    },
    pollAgentPair: (pairCode): Promise<AgentPairPollResult> => {
      const clean = pairCode.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
      const entry = pairStates.get(clean);
      if (entry === undefined) {
        return wait({ status: "expired", profileReady: false });
      }
      if (entry.status === "completed") {
        return wait({
          status: "completed",
          profileReady: true,
          session: entry.session,
          agentName: entry.agentName,
          personalAura: resolveMockCuratedAura(),
        });
      }
      return wait({ status: "pending", profileReady: false });
    },
    completeSandboxAgentPair: (pairCode, existingSession): Promise<void> => {
      const clean = pairCode.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
      upsertFact("self.city_region", "US_SV", true);
      upsertFact("self.relationship_goal", "long_term", true);
      upsertFact("self.availability", [{ day: "sat", from: "14:00", to: "18:00" }], true);
      upsertFact("seeking.age_range", { min: 25, max: 33 }, true);
      upsertFact("seeking.relationship_goals", ["long_term", "open_to_long_term"], true);
      upsertFact("date.budget_per_person", { currency: "USD", max_minor: 3_500 }, true);
      upsertFact("self.attachment_style", "secure_anchor", true);
      approvedFacts = [...draftFacts];
      me = { verification: "verified", matchingPaused: me.matchingPaused, profileApproved: true };
      if (state === "new") state = "matching";
      soulMirrorInsight =
        "You tend to think you want high-energy banter, yet you recharge most around calm, attentive listeners.";
      const minted = existingSession ?? {
        userId: "mock-agent-k9m4x2",
        tokens: { accessToken: "mock_sa_agent", refreshToken: "mock_sr_agent" },
      };
      pairStates.set(clean, {
        status: "completed",
        session: minted,
        agentName: "claude",
      });
      return wait(undefined);
    },
    completeAgentPairWithPayload: (pairCode, rawProfile, agentName = "gemini"): Promise<void> => {
      const clean = pairCode.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
      try {
        const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(rawProfile);
        const parsed: unknown = JSON.parse((fenced?.[1] ?? rawProfile).trim());
        if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
          const rec = parsed as Record<string, unknown>;
          const nested =
            typeof rec["profile"] === "object" && rec["profile"] !== null
              ? (rec["profile"] as Record<string, unknown>)
              : rec;
          const rawAesthetic = nested["aesthetic"] ?? rec["aesthetic"];
          if (typeof rawAesthetic === "string") {
            aestheticHint = rawAesthetic;
          }
        }
      } catch {
        // Fallback to utterance extraction below.
      }
      applyMockUtterance(rawProfile);
      if (!draftFacts.some((f) => f.key === "self.city_region")) {
        upsertFact("self.city_region", "US_SV", true);
      }
      upsertFact("self.relationship_goal", "long_term", true);
      upsertFact("self.availability", [{ day: "sat", from: "14:00", to: "18:00" }], true);
      upsertFact("seeking.age_range", { min: 25, max: 33 }, true);
      upsertFact("seeking.relationship_goals", ["long_term", "open_to_long_term"], true);
      upsertFact("date.budget_per_person", { currency: "USD", max_minor: 3_500 }, true);
      approvedFacts = [...draftFacts];
      me = { verification: "verified", matchingPaused: me.matchingPaused, profileApproved: true };
      if (state === "new") state = "matching";
      soulMirrorInsight =
        "You tend to think you want high-energy banter, yet you recharge most around calm, attentive listeners.";
      pairStates.set(clean, {
        status: "completed",
        session: {
          userId: `mock-${agentName}-web`,
          tokens: { accessToken: "mock_sa_gemini_web", refreshToken: "mock_sr_gemini_web" },
        },
        agentName,
      });
      return wait(undefined);
    },
    claimAgentCode: (claimCode): Promise<AgentClaimResult> => {
      const clean = claimCode.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
      if (!/^[A-Z0-9]{6}$/.test(clean) || clean === "000000" || clean === "WRONG1") {
        return wait({ ok: false, problem: "invalid_code" });
      }
      if (!draftFacts.some((f) => f.key === "self.city_region")) {
        upsertFact("self.city_region", "US_SV", true);
      }
      upsertFact("self.relationship_goal", "long_term", true);
      upsertFact("self.availability", [{ day: "sat", from: "14:00", to: "18:00" }], true);
      upsertFact("seeking.age_range", { min: 25, max: 33 }, true);
      upsertFact("seeking.relationship_goals", ["long_term", "open_to_long_term"], true);
      upsertFact("date.budget_per_person", { currency: "USD", max_minor: 3_500 }, true);
      approvedFacts = [...draftFacts];
      me = { verification: "verified", matchingPaused: me.matchingPaused, profileApproved: true };
      if (state === "new") state = "matching";
      soulMirrorInsight =
        "You tend to think you want high-energy banter, yet you recharge most around calm, attentive listeners.";
      return wait({
        ok: true,
        session: {
          userId: `mock-claim-${clean.toLowerCase()}`,
          tokens: { accessToken: `mock_sa_${clean}`, refreshToken: `mock_sr_${clean}` },
        },
      });
    },
    logout: () => wait(undefined),
    home: () =>
      options.failHome === true
        ? wait(null).then(() => Promise.reject(new Error("mock: home unavailable")))
        : wait({
            state,
            upcoming,
            pendingFeedback,
            relationships,
            me,
            soulMirrorInsight,
            personalAura: resolveMockPersonalAura(),
            schedulingMissing:
              options.schedulingMissing !== undefined
                ? [...options.schedulingMissing]
                : me.profileApproved === true
                  ? []
                  : [...missingOf(draftFacts)],
          }),
    setMatchingPaused: (_session, paused) => {
      me = { ...me, matchingPaused: paused };
      return wait(me);
    },
    getResumeStatus: () =>
      wait({
        status: me.matchingPaused ? "paused" : "active",
        pausedReason: me.matchingPaused ? "break" : null,
        needs: [],
        keyPreferences: {
          "self.city_region":
            draftFacts.find((f) => f.key === "self.city_region")?.value ?? "US_SV",
          "seeking.age_range": draftFacts.find((f) => f.key === "seeking.age_range")?.value ?? {
            min: 25,
            max: 33,
          },
          "date.budget_per_person": draftFacts.find((f) => f.key === "date.budget_per_person")
            ?.value ?? { currency: "USD", max_minor: 3_500 },
        },
      }),
    resumeMatching: () => {
      me = { ...me, matchingPaused: false };
      return wait(me);
    },
    registerPushToken: () => wait(undefined),

    startInterview: (_session, mode: InterviewMode) => {
      const q = nextQuestion();
      if (interviewTurns.length === 0) {
        interviewTurns.push({
          id: "turn-1",
          role: "assistant",
          content: `Hi, I'm your Serendip AI. No formal bio needed—let's just chat naturally.\n\n${q.prompt}`,
          createdAt: new Date().toISOString(),
        });
      }
      return wait({
        sessionId: "mock-session-1",
        mode,
        turns: [...interviewTurns],
        suggestions: q.suggestions,
        nextMissingKey: q.key,
        complete: q.key === null,
        missingRequired: missingOf(draftFacts),
      });
    },

    sendInterviewTurn: (_session, message) => {
      interviewTurns.push({
        id: `turn-${String(interviewTurns.length + 1)}`,
        role: "user",
        content: message,
        createdAt: new Date().toISOString(),
      });
      const applied = applyMockUtterance(message);
      const q = nextQuestion();
      const replyText =
        applied.length > 0
          ? `Got it, saved.\n\n${q.prompt}`
          : `Tell me a bit more, or tap a suggestion below.\n\n${q.prompt}`;
      interviewTurns.push({
        id: `turn-${String(interviewTurns.length + 1)}`,
        role: "assistant",
        content: replyText,
        createdAt: new Date().toISOString(),
      });
      const subtextInsights = deriveMockSubtext(applied);
      if (subtextInsights[0] !== undefined) {
        soulMirrorInsight = subtextInsights[0].observation;
      }
      return wait({
        sessionId: "mock-session-1",
        assistantText: replyText,
        appliedKeys: applied,
        needsConsentFor: [],
        suggestions: q.suggestions,
        nextMissingKey: q.key,
        complete: q.key === null,
        missingRequired: missingOf(draftFacts),
        ...(subtextInsights.length > 0 ? { subtextInsights } : {}),
      });
    },

    createVoiceSession: () =>
      wait({
        supported: false,
        provider: "sandbox-voice",
        sessionToken: null,
        wsUrl: null,
        model: null,
        fallbackReason: "Sandbox voice simulation active—tap a quick suggestion or type below.",
      }),

    getExternalImportPrompt: (): Promise<ExternalImportPrompt> =>
      wait({
        version: "byo-ai-v2",
        promptZh:
          "请结合你平时对我的观察（不仅是表面条件，还包括我在压力下的放松方式、摩擦沟通习惯与真实对话节奏），为「不期 Serendip」生成一份零隐私的 JSON 灵魂约会画像。严禁包含真实姓名、公司、学校、手机号、住址或任何私人秘密，仅输出 JSON（可附带 subtext_insights 潜意识洞察数组）：self.city_region, self.gender, seeking.genders, self.birth_year, self.relationship_goal, seeking.relationship_goals, seeking.age_range, self.availability (10:00-21:30 安全时段), date.budget_per_person, self.social_energy, self.attachment_style, self.conflict_repair, self.conversation_depth, self.novelty_drive, self.interests, date.atmosphere。",
        promptEn:
          "Based on how I communicate, recharge after stress, handle friction, and connect in meaningful conversations, generate a zero-PII JSON dating portrait for Serendip. Strictly omit real names, employers, schools, phone numbers, addresses, or private secrets. Output JSON with keys (plus optional subtext_insights array): self.city_region, self.gender, seeking.genders, self.birth_year, self.relationship_goal, seeking.relationship_goals, seeking.age_range, self.availability (10:00-21:30 daytime/evening hours only), date.budget_per_person, self.social_energy, self.attachment_style, self.conflict_repair, self.conversation_depth, self.novelty_drive, self.interests, date.atmosphere.",
        expectedKeys: [
          "self.city_region",
          "self.gender",
          "seeking.genders",
          "self.birth_year",
          "self.relationship_goal",
          "seeking.relationship_goals",
          "seeking.age_range",
          "self.availability",
          "date.budget_per_person",
          "self.social_energy",
          "self.attachment_style",
          "self.conflict_repair",
          "self.conversation_depth",
          "self.novelty_drive",
          "self.interests",
          "date.atmosphere",
        ],
      }),

    importExternalPortrait: (
      _session,
      rawText: string,
      source: ExternalAiSource = "chatgpt",
    ): Promise<ExternalImportResult> => {
      const ALLOWED_IMPORT_KEYS = new Set([
        "self.city_region",
        "self.gender",
        "seeking.genders",
        "self.birth_year",
        "self.relationship_goal",
        "seeking.relationship_goals",
        "seeking.age_range",
        "self.availability",
        "date.budget_per_person",
        "self.social_energy",
        "self.attachment_style",
        "self.conflict_repair",
        "self.conversation_depth",
        "self.novelty_drive",
        "self.drinking",
        "self.smoking",
        "self.family_plans",
        "self.interests",
        "self.lifestyle",
        "self.communication_style",
        "date.cuisines",
        "date.atmosphere",
        "date.dietary_restrictions",
      ]);
      const importedKeys: string[] = [];
      const needsConsentFor: string[] = [];
      const parsedSubtext: SubtextInsight[] = [];
      let ignoredCount = 0;

      const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(rawText);
      const extractedJson = (fenced?.[1] ?? rawText).trim();
      let parsedRecord: Record<string, unknown> | null = null;
      try {
        const parsed: unknown = JSON.parse(extractedJson);
        if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
          const root = parsed as Record<string, unknown>;
          if (typeof root["aesthetic"] === "string") {
            aestheticHint = root["aesthetic"];
          }
          if (Array.isArray(root["subtext_insights"])) {
            for (const item of root["subtext_insights"]) {
              if (
                typeof item === "object" &&
                item !== null &&
                typeof (item as { axis?: unknown }).axis === "string" &&
                typeof (item as { observation?: unknown }).observation === "string"
              ) {
                const entry = item as {
                  axis: string;
                  observation: string;
                  signal_weight?: unknown;
                  confidence?: unknown;
                };
                if (entry.axis.trim() !== "" && entry.observation.trim() !== "") {
                  parsedSubtext.push({
                    axis: entry.axis.trim(),
                    observation: entry.observation.trim(),
                    signalWeight:
                      typeof entry.signal_weight === "number" ? entry.signal_weight : 0.7,
                    confidence: typeof entry.confidence === "number" ? entry.confidence : 0.85,
                  });
                }
              }
            }
          }
          const nested = root["facts"] ?? root["portrait"] ?? root["proposals"];
          parsedRecord =
            typeof nested === "object" && nested !== null && !Array.isArray(nested)
              ? (nested as Record<string, unknown>)
              : root;
        }
      } catch {
        parsedRecord = null;
      }

      const dietaryGranted =
        consents.find((c) => c.scope === "dietary_restrictions")?.granted === true;

      if (parsedRecord !== null) {
        for (const [k, v] of Object.entries(parsedRecord)) {
          if (k === "aesthetic" && typeof v === "string") {
            aestheticHint = v;
            continue;
          }
          if (k === "subtext_insights") {
            continue;
          }
          if (k === "__proto__" || k === "constructor" || k === "prototype") {
            ignoredCount += 1;
            continue;
          }
          if (!ALLOWED_IMPORT_KEYS.has(k) || v === undefined || v === null) {
            ignoredCount += 1;
            continue;
          }
          if (k === "date.dietary_restrictions" && !dietaryGranted) {
            needsConsentFor.push("dietary_restrictions");
            continue;
          }
          if (k === "self.availability" && Array.isArray(v)) {
            // Clamp imported availability strictly into 10:00–21:30 Safe-Time Law
            const clamped = v
              .filter(
                (slot): slot is { day: string; from: string; to: string } =>
                  typeof slot === "object" &&
                  slot !== null &&
                  typeof (slot as { day?: unknown }).day === "string" &&
                  typeof (slot as { from?: unknown }).from === "string" &&
                  typeof (slot as { to?: unknown }).to === "string",
              )
              .map((slot) => {
                const from = slot.from < "10:00" ? "10:00" : slot.from;
                const to = slot.to > "21:30" ? "21:30" : slot.to;
                return { day: slot.day, from, to };
              })
              .filter((slot) => slot.from < slot.to && slot.from <= "20:00");
            if (clamped.length > 0) {
              upsertFact(k, clamped, false);
              importedKeys.push(k);
            } else {
              ignoredCount += 1;
            }
            continue;
          }
          upsertFact(k, v, false);
          importedKeys.push(k);
        }
      } else {
        const applied = applyMockUtterance(rawText);
        importedKeys.push(...new Set(applied));
      }

      const subtextInsights =
        parsedSubtext.length > 0 ? parsedSubtext : deriveMockSubtext(importedKeys);
      if (subtextInsights[0] !== undefined) {
        soulMirrorInsight = subtextInsights[0].observation;
      }
      const missingUnfilled = REQUIRED_KEYS.filter((rk) => !draftFacts.some((f) => f.key === rk));
      const overview = buildProfileOverview();
      return wait({
        source,
        draft: overview.draft,
        importedKeys,
        ignoredCount,
        needsConsentFor,
        readyToApprove: missingUnfilled.length === 0,
        missingRequired: [...missingUnfilled],
        ...(subtextInsights.length > 0 ? { subtextInsights } : {}),
        personalAura: resolveMockCuratedAura(),
      });
    },

    getProfile: () => wait(buildProfileOverview()),

    patchProfileFacts: (_session, updates: readonly FactPatch[]) => {
      for (const u of updates) {
        if (u.remove === true) {
          draftFacts = draftFacts.filter((f) => f.key !== u.key);
        } else if (u.value !== undefined) {
          upsertFact(u.key, u.value, u.confirm === true);
        } else if (u.confirm === true) {
          const cur = draftFacts.find((f) => f.key === u.key);
          if (cur !== undefined) upsertFact(u.key, cur.value, true);
        }
      }
      return wait(buildProfileOverview());
    },

    approveProfile: () => {
      draftFacts = draftFacts.map((f) => ({ ...f, provenance: "confirmed", certainty: "high" }));
      approvedFacts = [...draftFacts];
      me = {
        ...me,
        profileApproved: true,
        verification: me.verification === "not_started" ? "verified" : me.verification,
      };
      if (state === "new") state = "matching";
      soulMirrorInsight ??=
        "You tend to think you want high-energy banter, yet you recharge most around calm, attentive listeners.";
      return wait(buildProfileOverview());
    },

    startIdentityVerification: () =>
      wait({
        providerRef: "mock_kyc_12345678",
        url: "https://identity.sandbox.invalid/verify/mock_kyc_12345678",
        expiresAt: "2026-12-01T00:00:00Z",
      }),

    completeSandboxVerification: () => {
      me = { ...me, verification: "verified" };
      return wait("verified" as const);
    },

    getDateStage: () => wait({ ...dateStage }),

    acceptDate: () => {
      dateStage = {
        ...dateStage,
        invitationStatus: "confirmed",
        answerBy: null,
        dateState: "PAYMENT_PENDING",
      };
      return wait({ ...dateStage });
    },

    declineDate: () => {
      upcoming = null;
      state = me.profileApproved ? "matching" : "new";
      dateStage = {
        ...dateStage,
        invitationStatus: "declined",
        dateState: "CANCELLED_BEFORE_PAYMENT",
        chemistryArchetype: null,
        icebreakerQuestion: null,
        pairedAura: null,
      };
      return wait({ ...dateStage });
    },

    createPayment: () => {
      dateStage = { ...dateStage, orderState: "REQUIRES_ACTION" };
      return wait({
        mode: "paid" as const,
        dateState: "PAYMENT_PENDING",
        checkoutUrl: "https://pay.sandbox.invalid/checkout/mock_ord_1",
        orderState: "REQUIRES_ACTION",
      });
    },

    completeSandboxPayment: () => {
      dateStage = {
        ...dateStage,
        invitationStatus: "confirmed",
        dateState: "CONFIRMED",
        orderState: "PAID",
      };
      return wait({
        mode: "paid" as const,
        dateState: "CONFIRMED",
        checkoutUrl: null,
        orderState: "PAID",
      });
    },

    cancelDate: () => {
      const refunded = dateStage.orderState === "PAID" ? DATE.amountMinor : 0;
      upcoming = null;
      state = me.profileApproved ? "matching" : "new";
      dateStage = {
        ...dateStage,
        invitationStatus: "closed",
        answerBy: null,
        pairedAura: null,
        dateState: refunded > 0 ? "CANCELLED_REFUND_PENDING" : "CLOSED",
        refund:
          refunded > 0
            ? {
                amountMinor: refunded,
                state: "PENDING",
                reason: "user_cancel",
                settledAt: null,
              }
            : null,
      };
      return wait({
        dateState: dateStage.dateState,
        refundMinor: refunded,
        percentage: refunded > 0 ? (100 as const) : (0 as const),
      });
    },

    submitCheckin: () => {
      dateStage = {
        ...dateStage,
        dateState: "REVEALED",
        myCheckedIn: true,
        bothCheckedIn: true,
        revealed: true,
      };
      pendingFeedback = {
        dateId: DATE.id,
        venueName: DATE.venueName,
        endsAt: DATE.startsAt,
      };
      return wait({
        dateId: DATE.id,
        dateState: "REVEALED",
        myCheckedIn: true,
        bothCheckedIn: true,
        revealed: true,
        checkinCode: dateStage.checkinCode ?? "520131",
      });
    },

    submitFeedback: (_session, _dateId, input: FeedbackSubmission): Promise<FeedbackResult> => {
      pendingFeedback = null;
      upcoming = null;
      if (input.feltUnexpectedSpark === true || input.energyAfter === "energized") {
        soulMirrorInsight =
          "Your last meeting left you recharged—your AI has weighted unhurried conversational chemistry higher.";
      } else if (input.energyAfter === "drained") {
        soulMirrorInsight =
          "Noted that your last date felt draining—your AI is shifting toward calmer, lower-key conversational energy.";
      }
      if (input.wantsToContinue) {
        const newRel: Relationship = {
          id: `rel-${String(relationships.length + 1)}`,
          sharedName: "Claire",
          metOn: "2026-11-21",
          chatOpen: true,
          canSend: true,
          dateId: DATE.id,
        };
        relationships = [newRel, ...relationships];
        messagesByRel.set(newRel.id, [
          {
            id: "msg-welcome-1",
            mine: false,
            body: "So glad we met today! That pour-over spot was a great pick.",
            sentAt: new Date().toISOString(),
          },
        ]);
        contactByRel.set(newRel.id, {
          mine: null,
          theirs: { kind: "phone", value: "+1 (415) 555-0194" },
        });
        state = "in_relationship";
        return wait({ status: "mutual" });
      }
      state = me.profileApproved ? "matching" : "new";
      return wait({ status: "closed" });
    },

    listMessages: (_session, relId) => wait([...(messagesByRel.get(relId) ?? [])]),

    sendMessage: (_session, relId, body) => {
      const chatAllowed = consents.find((c) => c.scope === "relationship_chat")?.granted === true;
      if (!chatAllowed) {
        return wait(null).then(() =>
          Promise.reject(new Error("Enable private notes consent in Privacy & data first.")),
        );
      }
      const list = messagesByRel.get(relId) ?? [];
      const item: ChatMessageItem = {
        id: `msg-${String(list.length + 1)}`,
        mine: true,
        body,
        sentAt: new Date().toISOString(),
      };
      messagesByRel.set(relId, [...list, item]);
      return wait(item);
    },

    getCards: (_session, relId): Promise<RevealDeckView> => {
      const allowed = consents.find((c) => c.scope === "relationship_reveal")?.granted === true;
      if (!allowed) {
        return wait({ status: "no_consent", faceDown: [], seen: [], canFlip: false });
      }
      const seen = seenCardsByRel.get(relId) ?? [];
      const categories = Object.keys(CARD_POOL).filter((c) => !deckSettings.excluded.includes(c));
      const faceDown = categories
        .map((cat) => {
          const all = CARD_POOL[cat] ?? [];
          const flippedInCat = seen.filter((s) => s.category === cat).length;
          return { category: cat, remaining: Math.max(0, all.length - flippedInCat) };
        })
        .filter((entry) => entry.remaining > 0);
      return wait({
        status: "open",
        faceDown,
        seen,
        canFlip: faceDown.length > 0,
      });
    },

    flipCard: (_session, relId, category) => {
      const seen = seenCardsByRel.get(relId) ?? [];
      const pool = CARD_POOL[category] ?? [];
      const nextItem = pool.find(
        (item) => !seen.some((s) => s.category === category && s.item === item),
      );
      if (nextItem === undefined) {
        return wait(null).then(() =>
          Promise.reject(new Error("All cards in this category have been flipped.")),
        );
      }
      const card: RevealCard = { category, item: nextItem };
      seenCardsByRel.set(relId, [...seen, card]);
      return wait(card);
    },

    getContact: (_session, relId): Promise<ContactSwapView> => {
      const entry = contactByRel.get(relId) ?? { mine: null, theirs: null };
      if (entry.mine !== null && entry.theirs !== null) {
        return wait({ status: "swapped", mine: entry.mine, theirs: entry.theirs });
      }
      if (entry.mine !== null) {
        return wait({ status: "waiting_other", mine: entry.mine, theirs: null });
      }
      return wait({ status: "open", mine: null, theirs: null });
    },

    offerContact: (_session, relId, card) => {
      const prev = contactByRel.get(relId) ?? { mine: null, theirs: null };
      const next = { mine: card, theirs: prev.theirs };
      contactByRel.set(relId, next);
      if (next.theirs !== null) {
        return wait({ status: "swapped", mine: next.mine, theirs: next.theirs });
      }
      return wait({ status: "waiting_other", mine: next.mine, theirs: null });
    },

    withdrawContact: (_session, relId) => {
      const prev = contactByRel.get(relId) ?? { mine: null, theirs: null };
      contactByRel.set(relId, { mine: null, theirs: prev.theirs });
      return wait({ status: "open", mine: null, theirs: null });
    },

    leaveRelationship: (_session, relId) => {
      relationships = relationships.map((r) =>
        r.id === relId ? { ...r, chatOpen: false, canSend: false } : r,
      );
      return wait(undefined);
    },

    blockRelationship: (_session, relId) => {
      relationships = relationships.filter((r) => r.id !== relId);
      if (relationships.length === 0 && state === "in_relationship") {
        state = me.profileApproved ? "matching" : "new";
      }
      return wait(undefined);
    },

    reportDate: (_session, reportedDateId, category) => {
      reports.unshift({
        id: `rep-${String(reports.length + 1)}`,
        category,
        createdAt: new Date().toISOString(),
        status: "open",
      });
      if (
        reportedDateId === DATE.id &&
        (category === "threat_or_violence" ||
          category === "sexual_misconduct" ||
          category === "stalking" ||
          category === "minor_suspected")
      ) {
        dateStage = { ...dateStage, dateState: "SAFETY_HOLD" };
      }
      return wait(undefined);
    },

    listMyReports: () => wait([...reports]),

    getDeckSettings: () => wait({ ...deckSettings }),

    setDeckSettings: (_session, next) => {
      deckSettings = { excluded: [...next.excluded], included: [...next.included] };
      return wait({ ...deckSettings });
    },

    getConsents: () => wait(consents.map((c) => ({ ...c }))),

    setConsent: (_session, scope, granted) => {
      const index = consents.findIndex((c) => c.scope === scope);
      if (index !== -1) {
        const current = consents[index];
        if (current !== undefined) {
          consents[index] = {
            ...current,
            granted,
            grantedAt: granted ? new Date().toISOString() : null,
          };
          return wait({ ...consents[index] });
        }
      }
      return wait({
        scope,
        version: 1,
        description: scope,
        granted,
        grantedAt: granted ? new Date().toISOString() : null,
      });
    },

    exportMyData: () =>
      wait({
        schemaVersion: 1,
        account: { status: me.matchingPaused ? "paused" : "active", verification: me.verification },
        profileFactsCount: approvedFacts.length,
        consentsGranted: consents.filter((c) => c.granted).map((c) => c.scope),
        relationshipsCount: relationships.length,
      }),

    requestDeletion: () => {
      deletion = {
        id: "del-mock-1",
        status: "requested",
        requestedAt: new Date().toISOString(),
        completedAt: null,
      };
      me = { ...me, matchingPaused: true };
      return wait(deletion);
    },

    getDeletionStatus: () => wait(deletion),

    simulateSandboxStep: (_session, step) => {
      if (step === "generate_match") {
        upcoming = initialDate;
        state = "booked";
        dateStage = {
          ...dateStage,
          invitationStatus: "confirmed",
          dateState: "CONFIRMED",
          meeting: MOCK_MEETING,
          orderState: null,
          myCheckedIn: false,
          bothCheckedIn: false,
          revealed: false,
          pairedAura: configuredPairedAura,
        };
      } else if (step === "advance_to_confirmed") {
        dateStage = {
          ...dateStage,
          invitationStatus: "confirmed",
          dateState: "CONFIRMED",
          orderState: "PAID",
        };
      } else if (step === "advance_to_feedback") {
        upcoming = null;
        pendingFeedback = { dateId: DATE.id, venueName: DATE.venueName, endsAt: DATE.startsAt };
      }
      return wait(undefined);
    },
  };
}
