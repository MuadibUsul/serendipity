import { DATE_STATES, assertNever } from "@serendipity/domain";
import type { DateState } from "@serendipity/domain";
import { REPORT_STATES, effectOf, riskOf } from "@serendipity/safety";
import type { Category, Decision, ReportState, Risk } from "@serendipity/safety";

import type {
  AdminAnalyticsResponse,
  AdminAuditEventWireItem,
  AdminCreateVenueInput,
  AdminDateWireItem,
  AdminLiveSnapshot,
  AdminOverviewResponse,
  AdminReportDecision,
  AdminReportWireItem,
  AdminUserWireItem,
  AdminVenueWireItem,
  SafeVenueCategory,
} from "./api.js";

export { DATE_STATES, REPORT_STATES, riskOf };
export type { Category, DateState, Decision, ReportState, Risk, SafeVenueCategory };

export const SAFE_VENUE_CATEGORIES = [
  "public_cafe",
  "bookstore_cafe",
  "museum_cafe",
  "hotel_lounge",
  "public_library",
  "vinyl_music_cafe",
  "art_cinema_cafe",
  "botanical_garden_cafe",
] as const satisfies readonly SafeVenueCategory[];

export const SUPPORTED_CURRENCIES = ["USD", "CAD", "CNY"] as const;
export type SupportedCurrency = (typeof SUPPORTED_CURRENCIES)[number];

export const SUPPORTED_REGIONS = [
  "US_SV",
  "US_SF",
  "US_NYC",
  "US_SEA",
  "US_BOS",
  "US_LA",
  "CA_TOR",
  "CA_VAN",
] as const;
export type SupportedRegion = (typeof SUPPORTED_REGIONS)[number];

export const CURATED_PERSONAL_AURAS = [
  "coastal_mist",
  "alpine_sage",
  "warm_linen",
  "dusk_iris",
  "fjord_teal",
  "terracotta_clay",
  "rose_quartz",
  "moonlit_graphite",
] as const;
export type CuratedAuraId = (typeof CURATED_PERSONAL_AURAS)[number];

export const SAFE_HOURS_WINDOW_LABEL = "10:00–21:30";

export function safeVenueCategoryLabel(category: SafeVenueCategory): string {
  switch (category) {
    case "public_cafe":
      return "Public Café";
    case "bookstore_cafe":
      return "Bookstore Café";
    case "museum_cafe":
      return "Museum Café";
    case "hotel_lounge":
      return "Hotel Lounge";
    case "public_library":
      return "Public Library";
    case "vinyl_music_cafe":
      return "Vinyl & Music Café";
    case "art_cinema_cafe":
      return "Art Cinema Café";
    case "botanical_garden_cafe":
      return "Botanical Garden Café";
    default:
      return assertNever(category);
  }
}

export function formatAuraLabel(auraId: string | null | undefined): string {
  if (auraId === null || auraId === undefined || auraId.trim() === "") {
    return "Unassigned Aura";
  }
  switch (auraId.trim().toLowerCase()) {
    case "coastal_mist":
      return "Coastal Mist";
    case "alpine_sage":
      return "Alpine Sage";
    case "warm_linen":
      return "Warm Linen";
    case "dusk_iris":
      return "Dusk Iris";
    case "fjord_teal":
      return "Fjord Teal";
    case "terracotta_clay":
      return "Terracotta Clay";
    case "rose_quartz":
      return "Rose Quartz";
    case "moonlit_graphite":
      return "Moonlit Graphite";
    default:
      return auraId
        .trim()
        .split(/[_-]+/)
        .filter((part) => part !== "")
        .map((part) => part.slice(0, 1).toUpperCase() + part.slice(1).toLowerCase())
        .join(" ");
  }
}

export function auraBadgeClass(auraId: string | null | undefined): string {
  if (auraId === null || auraId === undefined) return "aura-badge";
  const clean = auraId.trim().toLowerCase();
  if ((CURATED_PERSONAL_AURAS as readonly string[]).includes(clean)) {
    return `aura-badge aura-badge--${clean}`;
  }
  return "aura-badge";
}

export function formatChannelLabel(channel: string | null | undefined): string {
  if (channel === null || channel === undefined || channel.trim() === "") {
    return "Direct / Legacy";
  }
  switch (channel.trim().toLowerCase()) {
    case "agent_pair":
      return "1-Line Agent Pair";
    case "agent_register":
      return "Agent Register";
    case "web_json_paste":
      return "Web AI JSON Paste";
    case "claim_code":
      return "6-Char Claim Code";
    default:
      return channel.trim();
  }
}

export function formatRegionLabel(region: string | null | undefined): string {
  if (region === null || region === undefined || region.trim() === "") {
    return "Unassigned";
  }
  switch (region.trim().toUpperCase()) {
    case "US_SV":
      return "US_SV · Silicon Valley";
    case "US_SF":
      return "US_SF · San Francisco";
    case "US_NYC":
      return "US_NYC · New York City";
    case "CA_TOR":
      return "CA_TOR · Toronto";
    default:
      return region.trim();
  }
}

export const ADMIN_VIEWS = ["overview", "dates", "venues", "safety", "users", "system"] as const;
export type AdminView = (typeof ADMIN_VIEWS)[number];

export const ACCOUNT_STATUSES = ["pending", "active", "paused", "suspended", "deleted"] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export type UserFilter = "ALL" | AccountStatus;

export const DATE_FILTER_OPTIONS = [
  "ALL",
  "INVITED",
  "PAYMENT_PENDING",
  "CONFIRMED",
  "CHECKIN_PARTIAL",
  "BOTH_CHECKED_IN",
  "REVEALED",
  "SAFETY_HOLD",
  "CANCELLED_REFUND_PENDING",
] as const satisfies readonly ("ALL" | DateState)[];

export type DateFilter = (typeof DATE_FILTER_OPTIONS)[number];

export interface AdminDateRow {
  readonly id: string;
  readonly time: string;
  readonly venue: string;
  readonly venueCategory: SafeVenueCategory;
  readonly isPublicSpace: boolean;
  readonly safeHoursVerified: boolean;
  readonly currency: string;
  readonly shareUsd: string;
  readonly status: DateState;
  readonly partiesSummary?: string;
  readonly progressSummary?: string;
}

export interface AdminVenueRow {
  readonly id: string;
  readonly name: string;
  readonly region?: string;
  readonly neighborhood?: string | null;
  readonly address?: string | null;
  readonly latitude?: number;
  readonly longitude?: number;
  readonly hood: string;
  readonly category: SafeVenueCategory;
  readonly isPublicSpace: boolean;
  readonly safeHoursWindow: string;
  readonly currency: string;
  readonly priceUsd: number;
  readonly priceFormatted?: string;
  readonly packageName: string;
  readonly dietary: readonly string[];
  readonly active: boolean;
  readonly venueStatus?: "active" | "pending" | "suspended" | "closed";
  readonly scheduledDatesCount?: number;
}

export interface AdminSafetyRow {
  readonly id: string;
  readonly category: Category;
  readonly risk: Risk;
  readonly context: string;
  readonly reportedUserId: string;
  readonly reporterRef?: string;
  readonly dateId?: string | null;
  readonly status: ReportState;
  readonly reviewStage?: "open" | "under_review" | "resolved";
  readonly accountSuspended?: boolean;
  readonly matchHoldActive?: boolean;
  readonly createdAtIso?: string;
  readonly lastDecisionNote: string | null;
}

export interface AdminUserRow {
  readonly id: string;
  readonly userRef: string;
  readonly region: string;
  readonly onboardingChannel: string;
  readonly personalAura: string | null;
  readonly matchReady: boolean;
  readonly createdAtIso: string | null;
  readonly maskedPhone: string;
  readonly kycVerified: boolean;
  readonly accountStatus: AccountStatus;
  readonly completedDates: number;
  readonly note: string;
}

export interface FeatureFlagRow {
  readonly key: string;
  readonly label: string;
  readonly enabled: boolean;
}

export interface OpsAuditEntry {
  readonly id: string;
  readonly timestampIso: string;
  readonly operatorId: string;
  readonly action: string;
  readonly targetId: string;
  readonly summary: string;
  readonly reason: string;
  readonly traceId?: string;
}

export type DateOpsAction =
  "confirm_venue" | "place_safety_hold" | "cancel_and_refund" | "force_majeure";
export type SafetyOpsAction = AdminReportDecision;

export type SensitiveOpsCommand =
  | {
      readonly kind: "date_action";
      readonly dateId: string;
      readonly action: DateOpsAction;
    }
  | {
      readonly kind: "venue_toggle";
      readonly venueId: string;
    }
  | {
      readonly kind: "venue_status";
      readonly venueId: string;
      readonly nextStatus: "active" | "suspended" | "closed";
    }
  | {
      readonly kind: "safety_decision";
      readonly ticketId: string;
      readonly decision: SafetyOpsAction;
    }
  | {
      readonly kind: "user_status";
      readonly userId: string;
      readonly nextStatus: "active" | "paused" | "suspended";
    }
  | {
      readonly kind: "flag_toggle";
      readonly flagKey: string;
    };

export interface ConfirmationSpec {
  readonly title: string;
  readonly targetId: string;
  readonly impact: string;
  readonly critical: boolean;
  readonly requiredToken: string | null;
  readonly confirmButtonLabel: string;
}

export interface AdminState {
  readonly view: AdminView;
  readonly search: string;
  readonly dateFilter: DateFilter;
  readonly userFilter: UserFilter;
  readonly analyticsDays: number;
  readonly dates: readonly AdminDateRow[];
  readonly venues: readonly AdminVenueRow[];
  readonly safety: readonly AdminSafetyRow[];
  readonly users: readonly AdminUserRow[];
  readonly flags: readonly FeatureFlagRow[];
  readonly auditLog: readonly OpsAuditEntry[];
  readonly liveOverview: AdminOverviewResponse | null;
  readonly liveAnalytics: AdminAnalyticsResponse | null;
  readonly lastSyncedIso: string | null;
  readonly loadingLive: boolean;
}

export const WEEKLY_DATES_SERIES = [
  { day: "Mon", dates: 14 },
  { day: "Tue", dates: 18 },
  { day: "Wed", dates: 22 },
  { day: "Thu", dates: 29 },
  { day: "Fri", dates: 46 },
  { day: "Sat", dates: 64 },
  { day: "Sun", dates: 52 },
] as const;

export const NEIGHBORHOOD_BALANCE = [
  { name: "Palo Alto · US_SV", pct: 88, count: "4 venues · 18 active dates" },
  { name: "Hayes Valley · US_SF", pct: 81, count: "3 venues · 14 active dates" },
  { name: "SoMa · US_SF", pct: 74, count: "3 venues · 11 active dates" },
  { name: "Mountain View · US_SV", pct: 62, count: "3 venues · 9 active dates" },
  { name: "The Mission · US_SF", pct: 56, count: "3 venues · 8 active dates" },
] as const;

export const PROVIDER_CATALOG = [
  {
    name: "1-Line Skill.md & Zero-PII Personal AI Onboarding",
    detail: "Passwordless ChatGPT / Claude / Agent connect, Web AI JSON paste & 6-char claim codes",
  },
  {
    name: "5-Layer Latent Soulmate & 8D Bayesian Memory Engine",
    detail: "3-round counterfactual micro-date rehearsal, Kalman posteriors & global cohort solver",
  },
  {
    name: "120-Exchange Cultural Spy-Craft Canon",
    detail:
      "12 taste domains · in-person call-and-response countersigns & double-blind contact swap",
  },
  {
    name: "18+ Attestation & Zero-Raw-PII Identity",
    detail: "Pseudonymous usr_<10hex> references · tab-scoped RBAC operator credentials",
  },
  {
    name: "AA Per-Person Venue Payments (USD/CAD/CNY)",
    detail: "Idempotent checkout orders, signed webhooks & 100% force-majeure refunds",
  },
  {
    name: "Safe Public Venues (10:00–21:30) & Check-In",
    detail: "DB-enforced US_SV & US_SF bookshops, museum cafés & roasters · zero midnight dates",
  },
] as const;

const DEFAULT_FLAGS: readonly FeatureFlagRow[] = [
  {
    key: "FEATURE_A2A_NEGOTIATION",
    label: "Autonomous A2A Date Negotiation",
    enabled: true,
  },
  {
    key: "FEATURE_PAID_BOOKING",
    label: "Licensed AA Per-Person Venue Booking",
    enabled: true,
  },
  {
    key: "FEATURE_LIVE_CHAT",
    label: "Post-Date Double-Blind Contact Swap",
    enabled: true,
  },
  {
    key: "FEATURE_VISUAL_MATCHING",
    label: "Optional Visual Preference Signal",
    enabled: false,
  },
];

export function formatMinorCurrency(amountMinor: number, currency: string): string {
  const code = currency.trim().toUpperCase();
  const major = (amountMinor / 100).toFixed(2);
  if (code === "USD") return `$${major}`;
  if (code === "CAD") return `CA$${major}`;
  if (code === "CNY" || code === "RMB") return `¥${major}`;
  return `${code} ${major}`;
}

export function formatUtcTimestamp(iso: string | null): string {
  if (iso === null || iso.trim() === "") return "Unscheduled";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Date(ms).toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

/**
 * Clean empty state used when unlocking a live RBAC `/v1/admin/*` session so
 * offline demo records are never blended with production records.
 */
export function createEmptyLiveAdminState(): AdminState {
  return {
    view: "overview",
    search: "",
    dateFilter: "ALL",
    userFilter: "ALL",
    analyticsDays: 7,
    dates: [],
    venues: [],
    safety: [],
    users: [],
    flags: DEFAULT_FLAGS,
    auditLog: [],
    liveOverview: null,
    liveAnalytics: null,
    lastSyncedIso: null,
    loadingLive: false,
  };
}

export function createInitialAdminState(): AdminState {
  return {
    view: "overview",
    search: "",
    dateFilter: "ALL",
    userFilter: "ALL",
    analyticsDays: 7,
    dates: [
      {
        id: "DT-9412",
        time: "Sat · 3:00 PM PT",
        venue: "Books Inc. Palo Alto · US_SV",
        venueCategory: "bookstore_cafe",
        isPublicSpace: true,
        safeHoursVerified: true,
        currency: "USD",
        shareUsd: "$38.00",
        status: "CONFIRMED",
      },
      {
        id: "DT-9418",
        time: "Sat · 4:30 PM PT",
        venue: "Blue Bottle · Hayes Valley",
        venueCategory: "public_cafe",
        isPublicSpace: true,
        safeHoursVerified: true,
        currency: "USD",
        shareUsd: "$42.00",
        status: "CHECKIN_PARTIAL",
      },
      {
        id: "DT-9421",
        time: "Sun · 2:00 PM PT",
        venue: "City Lights Bookstore Café · North Beach",
        venueCategory: "bookstore_cafe",
        isPublicSpace: true,
        safeHoursVerified: true,
        currency: "USD",
        shareUsd: "$34.00",
        status: "PAYMENT_PENDING",
      },
      {
        id: "DT-9425",
        time: "Sun · 4:30 PM PT",
        venue: "SFMOMA Café 5 · SoMa",
        venueCategory: "museum_cafe",
        isPublicSpace: true,
        safeHoursVerified: true,
        currency: "USD",
        shareUsd: "$48.00",
        status: "INVITED",
      },
      {
        id: "DT-9399",
        time: "Fri · 6:00 PM PT",
        venue: "Verve Coffee · Palo Alto",
        venueCategory: "public_cafe",
        isPublicSpace: true,
        safeHoursVerified: true,
        currency: "USD",
        shareUsd: "$32.00",
        status: "REVEALED",
      },
    ],
    venues: [
      {
        id: "VN-01",
        name: "Books Inc. Palo Alto",
        region: "US_SV",
        neighborhood: "Downtown Palo Alto",
        address: "317 University Ave, Palo Alto, CA",
        hood: "Downtown Palo Alto · US_SV",
        category: "bookstore_cafe",
        isPublicSpace: true,
        safeHoursWindow: SAFE_HOURS_WINDOW_LABEL,
        currency: "USD",
        priceUsd: 38,
        priceFormatted: "$38.00",
        packageName: "Pour-Over & Pastry for Two",
        dietary: ["Vegan", "Oat Milk"],
        active: true,
        venueStatus: "active",
      },
      {
        id: "VN-02",
        name: "Blue Bottle Kiosk",
        region: "US_SF",
        neighborhood: "Hayes Valley",
        hood: "Hayes Valley · US_SF",
        category: "public_cafe",
        isPublicSpace: true,
        safeHoursWindow: SAFE_HOURS_WINDOW_LABEL,
        currency: "USD",
        priceUsd: 42,
        priceFormatted: "$42.00",
        packageName: "Afternoon Espresso Tasting",
        dietary: ["Gluten-Free", "Vegan"],
        active: true,
        venueStatus: "active",
      },
      {
        id: "VN-03",
        name: "SFMOMA Café 5",
        region: "US_SF",
        neighborhood: "SoMa",
        hood: "SoMa · US_SF",
        category: "museum_cafe",
        isPublicSpace: true,
        safeHoursWindow: SAFE_HOURS_WINDOW_LABEL,
        currency: "USD",
        priceUsd: 48,
        priceFormatted: "$48.00",
        packageName: "Artisan Bakery & Tea Table",
        dietary: ["Vegetarian", "Nut-Free"],
        active: true,
        venueStatus: "active",
      },
      {
        id: "VN-04",
        name: "Red Rock Coffee",
        region: "US_SV",
        neighborhood: "Mountain View",
        hood: "Mountain View · US_SV",
        category: "public_cafe",
        isPublicSpace: true,
        safeHoursWindow: SAFE_HOURS_WINDOW_LABEL,
        currency: "USD",
        priceUsd: 34,
        priceFormatted: "$34.00",
        packageName: "Classic Espresso & Pastry",
        dietary: ["Vegetarian"],
        active: true,
        venueStatus: "active",
      },
      {
        id: "VN-05",
        name: "Fairmont Lobby Lounge",
        region: "CA_TOR",
        neighborhood: "Downtown Toronto",
        hood: "Downtown Toronto · CA_TOR",
        category: "hotel_lounge",
        isPublicSpace: true,
        safeHoursWindow: SAFE_HOURS_WINDOW_LABEL,
        currency: "CAD",
        priceUsd: 44,
        priceFormatted: "CA$44.00",
        packageName: "Afternoon Tea Table for Two",
        dietary: ["Vegan", "Gluten-Free"],
        active: false,
        venueStatus: "suspended",
      },
    ],
    safety: [
      {
        id: "SF-308",
        category: "threat_or_violence",
        risk: riskOf("threat_or_violence"),
        context: "DT-9418 · Hayes Valley",
        reportedUserId: "USR-4812",
        status: "open",
        lastDecisionNote: null,
      },
      {
        id: "SF-305",
        category: "no_show",
        risk: riskOf("no_show"),
        context: "DT-9380 · Palo Alto",
        reportedUserId: "USR-4819",
        status: "open",
        lastDecisionNote: null,
      },
      {
        id: "SF-299",
        category: "fake_identity",
        risk: riskOf("fake_identity"),
        context: "USR-4821 · Age verification escalation",
        reportedUserId: "USR-4821",
        status: "actioned",
        lastDecisionNote: "Held pending attestation retry",
      },
    ],
    users: [
      {
        id: "USR-APPLE-REVIEW",
        userRef: "USR-APPLE-REVIEW",
        region: "US_SV",
        onboardingChannel: "agent_pair",
        personalAura: "coastal_mist",
        matchReady: true,
        createdAtIso: "2026-12-15T18:00:00.000Z",
        maskedPhone: "Pseudonymous Ref",
        kycVerified: true,
        accountStatus: "active",
        completedDates: 2,
        note: "Store Review Demo",
      },
      {
        id: "USR-4812",
        userRef: "USR-4812",
        region: "US_SF",
        onboardingChannel: "web_json_paste",
        personalAura: "dusk_iris",
        matchReady: false,
        createdAtIso: "2026-12-16T19:00:00.000Z",
        maskedPhone: "Pseudonymous Ref",
        kycVerified: true,
        accountStatus: "paused",
        completedDates: 4,
        note: "Auto-held by SF-308",
      },
      {
        id: "USR-4819",
        userRef: "USR-4819",
        region: "US_SV",
        onboardingChannel: "agent_register",
        personalAura: "alpine_sage",
        matchReady: false,
        createdAtIso: "2026-12-17T20:00:00.000Z",
        maskedPhone: "Pseudonymous Ref",
        kycVerified: true,
        accountStatus: "paused",
        completedDates: 3,
        note: "",
      },
      {
        id: "USR-4821",
        userRef: "USR-4821",
        region: "US_SF",
        onboardingChannel: "claim_code",
        personalAura: "warm_linen",
        matchReady: false,
        createdAtIso: "2026-12-18T21:00:00.000Z",
        maskedPhone: "Pseudonymous Ref",
        kycVerified: false,
        accountStatus: "pending",
        completedDates: 0,
        note: "",
      },
    ],
    flags: DEFAULT_FLAGS,
    auditLog: [],
    liveOverview: null,
    liveAnalytics: null,
    lastSyncedIso: null,
    loadingLive: false,
  };
}

export function mapWireDate(item: AdminDateWireItem): AdminDateRow {
  return {
    id: item.id,
    time: formatUtcTimestamp(item.scheduled_at),
    venue: item.venue_name,
    venueCategory: item.venue_category ?? "public_cafe",
    isPublicSpace: item.is_public_space ?? true,
    safeHoursVerified: item.safe_hours_verified ?? true,
    currency: item.currency,
    shareUsd: formatMinorCurrency(item.amount_minor, item.currency),
    status: item.date_state,
    partiesSummary: `${item.party_a_ref} · ${item.party_b_ref}`,
    progressSummary: `paid:${String(item.payments.paid_count)}/2 · checkin:${String(item.checkins.checked_in_count)}/2${item.checkins.revealed ? " · revealed" : ""}`,
  };
}

export function mapWireVenue(item: AdminVenueWireItem): AdminVenueRow {
  const hoodLabel =
    item.neighborhood !== undefined && item.neighborhood !== null && item.neighborhood.trim() !== ""
      ? `${item.neighborhood} · ${item.region}`
      : item.region;
  const safeWindow = (item.safe_hours_window ?? SAFE_HOURS_WINDOW_LABEL).replace("-", "–");
  const accommodatesTags =
    item.accommodates !== undefined && item.accommodates.length > 0
      ? item.accommodates.slice(0, 6)
      : [];
  return {
    id: item.id,
    name: item.name,
    region: item.region,
    neighborhood: item.neighborhood ?? null,
    address: item.address ?? null,
    ...(item.latitude !== undefined ? { latitude: item.latitude } : {}),
    ...(item.longitude !== undefined ? { longitude: item.longitude } : {}),
    hood: hoodLabel,
    category: item.category ?? "public_cafe",
    isPublicSpace: item.is_public_space ?? true,
    safeHoursWindow: safeWindow,
    currency: item.currency,
    priceUsd: Math.round(item.amount_minor / 100),
    priceFormatted: formatMinorCurrency(item.amount_minor, item.currency),
    packageName:
      item.address !== undefined && item.address !== null && item.address.trim() !== ""
        ? `${item.address} · ${String(item.scheduled_dates_count)} scheduled date(s)`
        : `${String(item.scheduled_dates_count)} scheduled date(s)`,
    dietary: [`status:${item.status}`, ...accommodatesTags],
    active: item.active,
    venueStatus: item.status,
    scheduledDatesCount: item.scheduled_dates_count,
  };
}

export function mapWireReport(item: AdminReportWireItem): AdminSafetyRow {
  const datePart = item.date_id !== null ? `date:${item.date_id}` : "account-level";
  return {
    id: item.id,
    category: item.category,
    risk: item.risk,
    context: `${datePart} · reporter:${item.reporter_ref}`,
    reportedUserId: item.subject_ref,
    reporterRef: item.reporter_ref,
    dateId: item.date_id,
    status: item.status,
    reviewStage: item.review_stage,
    accountSuspended: item.effect.account_suspended,
    matchHoldActive: item.effect.match_hold_active,
    createdAtIso: item.created_at,
    lastDecisionNote: item.decision,
  };
}

export function mapWireUser(item: AdminUserWireItem): AdminUserRow {
  const validStatus: AccountStatus = (ACCOUNT_STATUSES as readonly string[]).includes(item.status)
    ? item.status
    : "active";
  return {
    id: item.id,
    userRef: item.user_ref,
    region: item.region ?? "Unassigned",
    onboardingChannel: item.onboarding_channel ?? "direct",
    personalAura: item.personal_aura,
    matchReady: item.match_ready,
    createdAtIso: item.created_at,
    maskedPhone: "REDACTED (Pseudonymous Ref)",
    kycVerified: item.age_verified,
    accountStatus: validStatus,
    completedDates: item.dates_count,
    note: "",
  };
}

function summarizeAuditMetadata(meta: Readonly<Record<string, unknown>> | null): {
  readonly summary: string;
  readonly reason: string;
  readonly traceId?: string;
} {
  if (meta === null) {
    return { summary: "Committed to app.audit_events", reason: "—" };
  }
  const reasonVal =
    typeof meta["reason"] === "string" && meta["reason"].trim() !== ""
      ? meta["reason"].trim()
      : "—";
  const traceVal =
    typeof meta["trace_id"] === "string" && meta["trace_id"].trim() !== ""
      ? meta["trace_id"].trim()
      : typeof meta["traceId"] === "string" && meta["traceId"].trim() !== ""
        ? meta["traceId"].trim()
        : undefined;

  const detailParts: string[] = [];
  for (const [key, value] of Object.entries(meta)) {
    if (key === "reason" || key === "trace_id" || key === "traceId") continue;
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      detailParts.push(`${key}:${String(value)}`);
    }
  }
  const summary =
    detailParts.length > 0 ? detailParts.slice(0, 4).join(" · ") : "Committed to app.audit_events";

  return {
    summary,
    reason: reasonVal,
    ...(traceVal !== undefined ? { traceId: traceVal } : {}),
  };
}

export function mapWireAuditEvent(item: AdminAuditEventWireItem): OpsAuditEntry {
  const actorLabel =
    item.actor_ref.trim() !== "" ? `${item.actor_type}:${item.actor_ref}` : item.actor_type;
  const targetLabel =
    item.object_type.trim() !== "" && item.object_id.trim() !== ""
      ? `${item.object_type}:${item.object_id}`
      : item.object_id || item.object_type;
  const parsedMeta = summarizeAuditMetadata(item.metadata);
  return {
    id: item.id,
    timestampIso: item.at,
    operatorId: actorLabel,
    action: item.action,
    targetId: targetLabel,
    summary: parsedMeta.summary,
    reason: parsedMeta.reason,
    ...(parsedMeta.traceId !== undefined ? { traceId: parsedMeta.traceId } : {}),
  };
}

export function hydrateFromLiveSnapshot(
  state: AdminState,
  snapshot: AdminLiveSnapshot,
): AdminState {
  let nextUsers: readonly AdminUserRow[];
  if (snapshot.users !== null) {
    nextUsers = snapshot.users.map(mapWireUser);
  } else {
    // Fallback pseudonymous derivation if an isolated mock omits /v1/admin/users
    const seenSubjects = new Map<string, AdminUserRow>();
    for (const r of snapshot.reports) {
      const accountStatus: AccountStatus = r.effect.account_suspended
        ? "suspended"
        : r.effect.match_hold_active
          ? "paused"
          : "active";
      seenSubjects.set(r.subject_ref, {
        id: r.subject_ref,
        userRef: r.subject_ref,
        region: "US_SF",
        onboardingChannel: "agent_pair",
        personalAura: null,
        matchReady: !r.effect.account_suspended && !r.effect.match_hold_active,
        createdAtIso: r.created_at,
        maskedPhone: "REDACTED (Pseudonymous Ref)",
        kycVerified: true,
        accountStatus,
        completedDates: 0,
        note: `Report ${r.id} (${r.review_stage})`,
      });
    }
    for (const d of snapshot.dates) {
      for (const ref of [d.party_a_ref, d.party_b_ref]) {
        if (!seenSubjects.has(ref)) {
          seenSubjects.set(ref, {
            id: ref,
            userRef: ref,
            region: "US_SF",
            onboardingChannel: "agent_pair",
            personalAura: null,
            matchReady: true,
            createdAtIso: d.scheduled_at,
            maskedPhone: "REDACTED (Pseudonymous Ref)",
            kycVerified: true,
            accountStatus: "active",
            completedDates: d.checkins.revealed ? 1 : 0,
            note: `Date ${d.id.slice(0, 8)}`,
          });
        }
      }
    }
    nextUsers = Array.from(seenSubjects.values());
  }

  const nextAuditLog =
    snapshot.auditEvents !== null ? snapshot.auditEvents.map(mapWireAuditEvent) : state.auditLog;

  return {
    ...state,
    dates: snapshot.dates.map(mapWireDate),
    venues: snapshot.venues.map(mapWireVenue),
    safety: snapshot.reports.map(mapWireReport),
    users: nextUsers,
    auditLog: nextAuditLog,
    liveOverview: snapshot.overview,
    liveAnalytics: snapshot.analytics ?? state.liveAnalytics,
    lastSyncedIso: snapshot.overview.generated_at,
    loadingLive: false,
  };
}

export function appendAuditEntry(state: AdminState, entry: Omit<OpsAuditEntry, "id">): AdminState {
  const auditId = `AUD-${String(state.auditLog.length + 1).padStart(4, "0")}`;
  return {
    ...state,
    auditLog: [{ id: auditId, ...entry }, ...state.auditLog],
  };
}

export function isTerminalDateState(status: DateState): boolean {
  switch (status) {
    case "COMPLETED":
    case "POST_DATE_FEEDBACK":
    case "CLOSED":
    case "EXPIRED":
    case "CANCELLED_BEFORE_PAYMENT":
    case "CANCELLED_REFUND_PENDING":
    case "PARTIAL_REFUND":
      return true;
    case "DRAFT":
    case "ELIGIBLE":
    case "INVITED":
    case "BOTH_ACCEPTED":
    case "PAYMENT_PENDING":
    case "BOTH_PAID":
    case "VENUE_RESERVED":
    case "CONFIRMED":
    case "CHECKIN_PARTIAL":
    case "BOTH_CHECKED_IN":
    case "REVEALED":
    case "NO_SHOW_UNDER_REVIEW":
    case "SAFETY_HOLD":
    case "VENUE_UNAVAILABLE":
    case "DISPUTED":
      return false;
    default:
      return assertNever(status);
  }
}

export function describeConfirmation(
  state: AdminState,
  command: SensitiveOpsCommand,
): ConfirmationSpec | null {
  switch (command.kind) {
    case "date_action": {
      const date = state.dates.find((d) => d.id === command.dateId);
      if (date === undefined) return null;
      switch (command.action) {
        case "confirm_venue":
          return {
            title: "Confirm Partner Venue Slot",
            targetId: date.id,
            impact: `Transitions ${date.id} (${date.venue}) to CONFIRMED and notifies both participants.`,
            critical: false,
            requiredToken: null,
            confirmButtonLabel: "Confirm Venue Slot",
          };
        case "place_safety_hold":
          return {
            title: "Place Immediate Safety Hold",
            targetId: date.id,
            impact: `Freezes ${date.id} in SAFETY_HOLD, halts check-in/reveal, and escalates to Trust & Safety.`,
            critical: true,
            requiredToken: date.id,
            confirmButtonLabel: "Place Safety Hold",
          };
        case "cancel_and_refund":
        case "force_majeure":
          return {
            title: "Force-Majeure Cancel & 100% AA Refund",
            targetId: date.id,
            impact: `Cancels ${date.id} (${date.venue}) and triggers unconditional 100% force-majeure AA refunds (${date.shareUsd} per paid order) plus privacy-safe push notifications.`,
            critical: true,
            requiredToken: date.id,
            confirmButtonLabel: "Execute 100% Force-Majeure Refund",
          };
        default:
          return assertNever(command.action);
      }
    }
    case "venue_toggle": {
      const venue = state.venues.find((v) => v.id === command.venueId);
      if (venue === undefined) return null;
      return {
        title: venue.active ? "Suspend Partner Venue" : "Activate Partner Venue",
        targetId: venue.id,
        impact: venue.active
          ? `Removes ${venue.name} from new A2A date slot proposals until reactivated.`
          : `Restores ${venue.name} (${venue.priceFormatted ?? `$${String(venue.priceUsd)}`} AA) to active venue matching.`,
        critical: false,
        requiredToken: null,
        confirmButtonLabel: venue.active ? "Suspend Venue" : "Activate Venue",
      };
    }
    case "venue_status": {
      const venue = state.venues.find((v) => v.id === command.venueId);
      if (venue === undefined) return null;
      const isClosed = command.nextStatus === "closed";
      return {
        title:
          command.nextStatus === "active"
            ? "Activate Partner Venue"
            : command.nextStatus === "suspended"
              ? "Suspend Partner Venue"
              : "Close Partner Venue",
        targetId: venue.id,
        impact:
          command.nextStatus === "active"
            ? `Restores ${venue.name} (${venue.hood}) to active A2A date matching in ${SAFE_HOURS_WINDOW_LABEL} safe hours.`
            : `Sets ${venue.name} (${venue.hood}) to "${command.nextStatus}" and halts new date slot assignments.`,
        critical: isClosed,
        requiredToken: isClosed ? venue.id : null,
        confirmButtonLabel:
          command.nextStatus === "active"
            ? "Activate Venue"
            : command.nextStatus === "suspended"
              ? "Suspend Venue"
              : "Close Venue",
      };
    }
    case "safety_decision": {
      const ticket = state.safety.find((s) => s.id === command.ticketId);
      if (ticket === undefined) return null;
      switch (command.decision) {
        case "uphold":
        case "suspend":
          return {
            title: "Uphold Report & Suspend Account",
            targetId: ticket.id,
            impact: `Marks ${ticket.id} actioned, suspends ${ticket.reportedUserId}, and updates reporter view to "handled". Never disclose reporter identity or report text.`,
            critical: true,
            requiredToken: ticket.id,
            confirmButtonLabel: "Uphold & Suspend",
          };
        case "under_review":
          return {
            title: "Place Report Under Review & Hold Matching",
            targetId: ticket.id,
            impact: `Escalates ${ticket.id} to review_stage="under_review" and places an active match hold on ${ticket.reportedUserId} pending investigation.`,
            critical: false,
            requiredToken: null,
            confirmButtonLabel: "Mark Under Review",
          };
        case "warn":
          return {
            title: "Record Warning & Release Match Hold",
            targetId: ticket.id,
            impact: `Marks ${ticket.id} actioned, records a formal policy warning on ${ticket.reportedUserId}, and releases the match hold while keeping the pair permanently blocked.`,
            critical: false,
            requiredToken: null,
            confirmButtonLabel: "Issue Warning",
          };
        case "dismiss":
          return {
            title: "Dismiss Unfounded Safety Report",
            targetId: ticket.id,
            impact: `Closes ${ticket.id} as dismissed and releases any temporary match hold on ${ticket.reportedUserId} (pair block remains permanent).`,
            critical: false,
            requiredToken: null,
            confirmButtonLabel: "Dismiss Report",
          };
        case "overturn_appeal":
          return {
            title: "Overturn Suspension on Appeal",
            targetId: ticket.id,
            impact: `Transitions ${ticket.id} to overturned and restores ${ticket.reportedUserId} to active status. Must be decided by a different staff reviewer per safety runbook §4.`,
            critical: true,
            requiredToken: ticket.id,
            confirmButtonLabel: "Overturn & Restore",
          };
        default:
          return assertNever(command.decision);
      }
    }
    case "user_status": {
      const user = state.users.find((u) => u.id === command.userId);
      if (user === undefined) return null;
      const isSuspend = command.nextStatus === "suspended";
      const displayRef = user.userRef;
      return {
        title: isSuspend
          ? "Suspend Member Account"
          : command.nextStatus === "paused"
            ? "Pause Member Matching"
            : "Reactivate Member Account",
        targetId: displayRef,
        impact: `Updates ${displayRef} (${user.region}) from "${user.accountStatus}" to "${command.nextStatus}" via POST /v1/admin/users/:id/status and records an audit event.`,
        critical: isSuspend,
        requiredToken: isSuspend ? displayRef : null,
        confirmButtonLabel:
          command.nextStatus === "active"
            ? "Reactivate Member"
            : command.nextStatus === "paused"
              ? "Pause Member"
              : "Suspend Member",
      };
    }
    case "flag_toggle": {
      const flag = state.flags.find((f) => f.key === command.flagKey);
      if (flag === undefined) return null;
      const next = !flag.enabled;
      return {
        title: `${next ? "Enable" : "Disable"} Runtime Feature Switch`,
        targetId: flag.key,
        impact: `Staged change for ${flag.key} (${flag.label}) -> ${next ? "ENABLED" : "DISABLED"}. Verify against compose.prod.yml environment variables on deploy.`,
        critical: true,
        requiredToken: flag.key,
        confirmButtonLabel: next ? "Enable Flag" : "Disable Flag",
      };
    }
    default:
      return assertNever(command);
  }
}

export interface ApplyOpsInput {
  readonly command: SensitiveOpsCommand;
  readonly reason: string;
  readonly typedToken: string;
  readonly acknowledgedRunbook: boolean;
  readonly operatorId: string;
  readonly nowIso: string;
}

export type ApplyOpsOutcome =
  | { readonly ok: true; readonly state: AdminState; readonly toast: string }
  | { readonly ok: false; readonly error: string };

export const MIN_AUDIT_REASON_LENGTH = 8;
export const MAX_AUDIT_REASON_LENGTH = 500;

export function validateConfirmationGates(
  spec: ConfirmationSpec,
  input: Pick<ApplyOpsInput, "reason" | "typedToken" | "acknowledgedRunbook">,
):
  | { readonly ok: true; readonly trimmedReason: string }
  | { readonly ok: false; readonly error: string } {
  const trimmedReason = input.reason.trim();
  if (trimmedReason.length < MIN_AUDIT_REASON_LENGTH) {
    return {
      ok: false,
      error: `Enter an audit reason of at least ${String(MIN_AUDIT_REASON_LENGTH)} characters.`,
    };
  }
  if (trimmedReason.length > MAX_AUDIT_REASON_LENGTH) {
    return { ok: false, error: "Audit reason must be 500 characters or fewer." };
  }

  if (spec.critical) {
    if (!input.acknowledgedRunbook) {
      return {
        ok: false,
        error: "Acknowledge the production operations runbook check before confirming.",
      };
    }
    if (spec.requiredToken !== null && input.typedToken.trim() !== spec.requiredToken) {
      return {
        ok: false,
        error: `Type "${spec.requiredToken}" exactly to confirm this critical action.`,
      };
    }
  }
  return { ok: true, trimmedReason };
}

export function applyOpsCommand(state: AdminState, input: ApplyOpsInput): ApplyOpsOutcome {
  const spec = describeConfirmation(state, input.command);
  if (spec === null) {
    return { ok: false, error: "Target record no longer exists." };
  }

  const gate = validateConfirmationGates(spec, input);
  if (!gate.ok) return gate;
  const trimmedReason = gate.trimmedReason;

  const auditId = `AUD-${String(state.auditLog.length + 1).padStart(4, "0")}`;

  switch (input.command.kind) {
    case "date_action": {
      const { dateId, action } = input.command;
      const current = state.dates.find((d) => d.id === dateId);
      if (current === undefined) return { ok: false, error: "Date not found." };

      let nextStatus: DateState;
      switch (action) {
        case "confirm_venue":
          nextStatus = "CONFIRMED";
          break;
        case "place_safety_hold":
          nextStatus = "SAFETY_HOLD";
          break;
        case "cancel_and_refund":
        case "force_majeure":
          nextStatus =
            current.status === "INVITED" || current.status === "BOTH_ACCEPTED"
              ? "CANCELLED_BEFORE_PAYMENT"
              : "CANCELLED_REFUND_PENDING";
          break;
        default:
          return assertNever(action);
      }

      const nextDates = state.dates.map((d) =>
        d.id === dateId ? { ...d, status: nextStatus } : d,
      );
      const entry: OpsAuditEntry = {
        id: auditId,
        timestampIso: input.nowIso,
        operatorId: input.operatorId,
        action: `date.${action}`,
        targetId: dateId,
        summary: `${current.status} -> ${nextStatus}`,
        reason: trimmedReason,
      };
      return {
        ok: true,
        state: { ...state, dates: nextDates, auditLog: [entry, ...state.auditLog] },
        toast: `${dateId} moved to ${nextStatus}`,
      };
    }

    case "venue_toggle": {
      const { venueId } = input.command;
      const venue = state.venues.find((v) => v.id === venueId);
      if (venue === undefined) return { ok: false, error: "Venue not found." };
      const nextActive = !venue.active;
      const nextStatus: "active" | "suspended" = nextActive ? "active" : "suspended";
      const nextVenues = state.venues.map((v) =>
        v.id === venueId ? { ...v, active: nextActive, venueStatus: nextStatus } : v,
      );
      const entry: OpsAuditEntry = {
        id: auditId,
        timestampIso: input.nowIso,
        operatorId: input.operatorId,
        action: nextActive ? "venue.activate" : "venue.suspend",
        targetId: venueId,
        summary: `${venue.name} -> ${nextActive ? "ACTIVE" : "SUSPENDED"}`,
        reason: trimmedReason,
      };
      return {
        ok: true,
        state: { ...state, venues: nextVenues, auditLog: [entry, ...state.auditLog] },
        toast: `${venue.name} ${nextActive ? "activated" : "suspended"}`,
      };
    }

    case "venue_status": {
      const { venueId, nextStatus } = input.command;
      const venue = state.venues.find((v) => v.id === venueId);
      if (venue === undefined) return { ok: false, error: "Venue not found." };
      const nextActive = nextStatus === "active";
      const nextVenues = state.venues.map((v) =>
        v.id === venueId ? { ...v, active: nextActive, venueStatus: nextStatus } : v,
      );
      const entry: OpsAuditEntry = {
        id: auditId,
        timestampIso: input.nowIso,
        operatorId: input.operatorId,
        action: `venue.${nextStatus}`,
        targetId: venueId,
        summary: `${venue.name} -> ${nextStatus.toUpperCase()}`,
        reason: trimmedReason,
      };
      return {
        ok: true,
        state: { ...state, venues: nextVenues, auditLog: [entry, ...state.auditLog] },
        toast: `${venue.name} status updated to ${nextStatus}`,
      };
    }

    case "safety_decision": {
      const { ticketId, decision } = input.command;
      const ticket = state.safety.find((s) => s.id === ticketId);
      if (ticket === undefined) return { ok: false, error: "Safety report not found." };

      let nextReportState: ReportState;
      let nextReviewStage: "open" | "under_review" | "resolved" = "resolved";
      let nextUserStatus: AccountStatus | null = null;

      if (decision === "overturn_appeal") {
        if (ticket.status !== "actioned") {
          return { ok: false, error: "Only actioned reports can be overturned on appeal." };
        }
        nextReportState = "overturned";
        nextUserStatus = "active";
      } else if (decision === "under_review") {
        if (ticket.status !== "open") {
          return { ok: false, error: "Only open reports can be marked under review." };
        }
        nextReportState = "open";
        nextReviewStage = "under_review";
        nextUserStatus = "paused";
      } else {
        if (ticket.status !== "open") {
          return { ok: false, error: "Only open reports can receive an initial decision." };
        }
        const normalizedDecision: Decision = decision === "uphold" ? "suspend" : decision;
        const effect = effectOf(normalizedDecision);
        nextReportState = effect.report;
        if (effect.suspend) {
          nextUserStatus = "suspended";
        } else if (effect.releaseHold) {
          nextUserStatus = "active";
        }
      }

      const nextSafety = state.safety.map((s) =>
        s.id === ticketId
          ? {
              ...s,
              status: nextReportState,
              reviewStage: nextReviewStage,
              lastDecisionNote: trimmedReason,
            }
          : s,
      );
      const nextUsers =
        nextUserStatus === null
          ? state.users
          : state.users.map((u) =>
              u.id === ticket.reportedUserId || u.userRef === ticket.reportedUserId
                ? { ...u, accountStatus: nextUserStatus }
                : u,
            );

      const entry: OpsAuditEntry = {
        id: auditId,
        timestampIso: input.nowIso,
        operatorId: input.operatorId,
        action: `safety.${decision}`,
        targetId: ticketId,
        summary: `${ticket.status} -> ${nextReportState} (${ticket.reportedUserId})`,
        reason: trimmedReason,
      };
      return {
        ok: true,
        state: {
          ...state,
          safety: nextSafety,
          users: nextUsers,
          auditLog: [entry, ...state.auditLog],
        },
        toast:
          decision === "under_review"
            ? `Safety report ${ticketId} marked under review`
            : `Safety report ${ticketId} marked ${nextReportState}`,
      };
    }

    case "user_status": {
      const { userId, nextStatus } = input.command;
      const user = state.users.find((u) => u.id === userId);
      if (user === undefined) return { ok: false, error: "User not found." };
      const nextUsers = state.users.map((u) =>
        u.id === userId
          ? {
              ...u,
              accountStatus: nextStatus,
              matchReady: nextStatus === "active" ? u.matchReady : false,
            }
          : u,
      );
      const entry: OpsAuditEntry = {
        id: auditId,
        timestampIso: input.nowIso,
        operatorId: input.operatorId,
        action: `user.${nextStatus}`,
        targetId: user.userRef,
        summary: `${user.accountStatus} -> ${nextStatus}`,
        reason: trimmedReason,
      };
      return {
        ok: true,
        state: { ...state, users: nextUsers, auditLog: [entry, ...state.auditLog] },
        toast: `${user.userRef} status updated to ${nextStatus}`,
      };
    }

    case "flag_toggle": {
      const { flagKey } = input.command;
      const flag = state.flags.find((f) => f.key === flagKey);
      if (flag === undefined) return { ok: false, error: "Feature flag not found." };
      const nextEnabled = !flag.enabled;
      const nextFlags = state.flags.map((f) =>
        f.key === flagKey ? { ...f, enabled: nextEnabled } : f,
      );
      const entry: OpsAuditEntry = {
        id: auditId,
        timestampIso: input.nowIso,
        operatorId: input.operatorId,
        action: "flag.toggle",
        targetId: flagKey,
        summary: `${flagKey} -> ${nextEnabled ? "ENABLED" : "DISABLED"}`,
        reason: trimmedReason,
      };
      return {
        ok: true,
        state: { ...state, flags: nextFlags, auditLog: [entry, ...state.auditLog] },
        toast: `${flagKey} set to ${nextEnabled ? "ENABLED" : "DISABLED"}`,
      };
    }

    default:
      return assertNever(input.command);
  }
}

export interface AddVenueInput {
  readonly name: string;
  readonly region?: string;
  readonly hood: string;
  readonly address?: string;
  readonly latitude?: number;
  readonly longitude?: number;
  readonly priceUsd: number;
  readonly currency?: string;
  readonly category?: SafeVenueCategory;
  readonly packageName: string;
  readonly dietaryRaw: string;
  readonly reason?: string;
  readonly operatorId: string;
  readonly nowIso: string;
}

function isSafeVenueCategory(value: string | undefined): value is SafeVenueCategory {
  return value !== undefined && (SAFE_VENUE_CATEGORIES as readonly string[]).includes(value);
}

export function validateLiveVenueInput(raw: {
  readonly name: string;
  readonly region: string;
  readonly neighborhood: string;
  readonly address: string;
  readonly category: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly priceMajor: number;
  readonly currency: string;
  readonly dietaryRaw: string;
  readonly reason: string;
}):
  | { readonly ok: true; readonly payload: AdminCreateVenueInput }
  | { readonly ok: false; readonly error: string } {
  const name = raw.name.trim();
  const region = raw.region.trim().toUpperCase();
  const neighborhood = raw.neighborhood.trim();
  const address = raw.address.trim();
  const currency = (raw.currency.trim() || "USD").toUpperCase();
  const reason = raw.reason.trim();

  if (name.length < 2 || name.length > 80) {
    return { ok: false, error: "Venue name must be between 2 and 80 characters." };
  }
  if (!(SUPPORTED_REGIONS as readonly string[]).includes(region)) {
    return {
      ok: false,
      error: "Select a supported corridor region (US_SV, US_SF, US_NYC, CA_TOR).",
    };
  }
  if (neighborhood.length < 2 || neighborhood.length > 80) {
    return { ok: false, error: "Neighborhood must be between 2 and 80 characters." };
  }
  if (!isSafeVenueCategory(raw.category)) {
    return { ok: false, error: "Select a verified public venue category." };
  }
  if (!Number.isFinite(raw.latitude) || raw.latitude < -90 || raw.latitude > 90) {
    return { ok: false, error: "Latitude must be a valid coordinate between -90 and 90." };
  }
  if (!Number.isFinite(raw.longitude) || raw.longitude < -180 || raw.longitude > 180) {
    return { ok: false, error: "Longitude must be a valid coordinate between -180 and 180." };
  }
  const maxMajor = currency === "CNY" ? 2000 : 300;
  if (!Number.isFinite(raw.priceMajor) || raw.priceMajor < 10 || raw.priceMajor > maxMajor) {
    return {
      ok: false,
      error: `AA package price must be between 10 and ${String(maxMajor)} ${currency}.`,
    };
  }
  if (reason.length < MIN_AUDIT_REASON_LENGTH || reason.length > MAX_AUDIT_REASON_LENGTH) {
    return {
      ok: false,
      error: `Enter an audit reason between ${String(MIN_AUDIT_REASON_LENGTH)} and ${String(MAX_AUDIT_REASON_LENGTH)} characters.`,
    };
  }

  const accommodates = raw.dietaryRaw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "")
    .slice(0, 8);

  return {
    ok: true,
    payload: {
      name,
      region,
      neighborhood,
      ...(address !== "" ? { address } : {}),
      category: raw.category,
      latitude: raw.latitude,
      longitude: raw.longitude,
      amount_minor: Math.round(raw.priceMajor * 100),
      currency,
      accommodates,
      reason,
    },
  };
}

export function addPartnerVenue(state: AdminState, input: AddVenueInput): ApplyOpsOutcome {
  const name = input.name.trim();
  const region = (input.region ?? "US_SV").trim().toUpperCase();
  const hood = input.hood.trim();
  const address = (input.address ?? "").trim();
  const packageName = input.packageName.trim();
  const currency = (input.currency ?? "USD").trim().toUpperCase();
  const category: SafeVenueCategory = isSafeVenueCategory(input.category)
    ? input.category
    : "public_cafe";
  if (name.length < 2 || name.length > 80) {
    return { ok: false, error: "Venue name must be between 2 and 80 characters." };
  }
  if (hood.length < 2 || hood.length > 80) {
    return { ok: false, error: "Neighborhood must be between 2 and 80 characters." };
  }
  if (
    input.latitude !== undefined &&
    (!Number.isFinite(input.latitude) || input.latitude < -90 || input.latitude > 90)
  ) {
    return { ok: false, error: "Latitude must be between -90 and 90." };
  }
  if (
    input.longitude !== undefined &&
    (!Number.isFinite(input.longitude) || input.longitude < -180 || input.longitude > 180)
  ) {
    return { ok: false, error: "Longitude must be between -180 and 180." };
  }
  if (input.reason !== undefined && input.reason.trim().length < MIN_AUDIT_REASON_LENGTH) {
    return {
      ok: false,
      error: `Enter an audit reason of at least ${String(MIN_AUDIT_REASON_LENGTH)} characters.`,
    };
  }
  const maxMajor = currency === "CNY" ? 2000 : 300;
  if (!Number.isFinite(input.priceUsd) || input.priceUsd < 10 || input.priceUsd > maxMajor) {
    return {
      ok: false,
      error: `AA package price must be between 10 and ${String(maxMajor)} ${currency}.`,
    };
  }

  const dietary = input.dietaryRaw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "")
    .slice(0, 8);

  const venueId = `VN-${String(state.venues.length + 1).padStart(2, "0")}`;
  const roundedMajor = Math.round(input.priceUsd);
  const priceFormatted = formatMinorCurrency(roundedMajor * 100, currency);
  const hoodDisplay = hood.includes(region) ? hood : `${hood} · ${region}`;
  const created: AdminVenueRow = {
    id: venueId,
    name,
    region,
    neighborhood: hood,
    ...(address !== "" ? { address } : {}),
    ...(input.latitude !== undefined ? { latitude: input.latitude } : {}),
    ...(input.longitude !== undefined ? { longitude: input.longitude } : {}),
    hood: hoodDisplay,
    category,
    isPublicSpace: true,
    safeHoursWindow: SAFE_HOURS_WINDOW_LABEL,
    currency,
    priceUsd: roundedMajor,
    priceFormatted,
    packageName: packageName !== "" ? packageName.slice(0, 100) : "Curated Table for Two",
    dietary,
    active: true,
    venueStatus: "active",
  };

  const auditId = `AUD-${String(state.auditLog.length + 1).padStart(4, "0")}`;
  const entry: OpsAuditEntry = {
    id: auditId,
    timestampIso: input.nowIso,
    operatorId: input.operatorId,
    action: "venue.create",
    targetId: venueId,
    summary: `Added ${name} (${hoodDisplay}, ${safeVenueCategoryLabel(category)}) at ${priceFormatted} AA`,
    reason:
      input.reason !== undefined && input.reason.trim() !== ""
        ? input.reason.trim()
        : "Partner venue onboarding (verified public space, 10:00–21:30)",
  };

  return {
    ok: true,
    state: {
      ...state,
      view: "venues",
      venues: [created, ...state.venues],
      auditLog: [entry, ...state.auditLog],
    },
    toast: `Added partner venue: ${name}`,
  };
}

const FORMULA_PREFIX = /^[=+\-@\t\r]/;

function escapeCsvCell(raw: string): string {
  const safe = FORMULA_PREFIX.test(raw) ? `'${raw}` : raw;
  const escaped = safe.replaceAll('"', '""');
  return `"${escaped}"`;
}

/**
 * Exports shift audit records to RFC 4180 CSV while neutralizing spreadsheet
 * formula injection (`=`, `+`, `-`, `@`, `\t`, `\r` prefixes).
 */
export function formatAuditLogCsv(entries: readonly OpsAuditEntry[]): string {
  const header = [
    "audit_id",
    "timestamp_utc",
    "operator_id",
    "action",
    "target_id",
    "transition",
    "reason",
    "trace_id",
  ].join(",");

  const rows = entries.map((entry) =>
    [
      escapeCsvCell(entry.id),
      escapeCsvCell(entry.timestampIso),
      escapeCsvCell(entry.operatorId),
      escapeCsvCell(entry.action),
      escapeCsvCell(entry.targetId),
      escapeCsvCell(entry.summary),
      escapeCsvCell(entry.reason),
      escapeCsvCell(entry.traceId ?? ""),
    ].join(","),
  );

  return [header, ...rows].join("\r\n");
}
