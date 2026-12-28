import { DATE_STATES, assertNever } from "@serendipity/domain";
import type { DateState } from "@serendipity/domain";
import { REPORT_STATES, effectOf, riskOf } from "@serendipity/safety";
import type { Category, Decision, ReportState, Risk } from "@serendipity/safety";

import type {
  AdminDateWireItem,
  AdminLiveSnapshot,
  AdminOverviewResponse,
  AdminReportDecision,
  AdminReportWireItem,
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
] as const satisfies readonly SafeVenueCategory[];

export const SUPPORTED_CURRENCIES = ["USD", "CAD", "CNY"] as const;
export type SupportedCurrency = (typeof SUPPORTED_CURRENCIES)[number];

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
    default:
      return assertNever(category);
  }
}

export const ADMIN_VIEWS = ["overview", "dates", "venues", "safety", "users", "system"] as const;
export type AdminView = (typeof ADMIN_VIEWS)[number];

export const ACCOUNT_STATUSES = ["pending", "active", "paused", "suspended", "deleted"] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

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
  readonly dates: readonly AdminDateRow[];
  readonly venues: readonly AdminVenueRow[];
  readonly safety: readonly AdminSafetyRow[];
  readonly users: readonly AdminUserRow[];
  readonly flags: readonly FeatureFlagRow[];
  readonly auditLog: readonly OpsAuditEntry[];
  readonly liveOverview: AdminOverviewResponse | null;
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
  { name: "The Mission", pct: 92, count: "184 verified" },
  { name: "Hayes Valley", pct: 81, count: "146 verified" },
  { name: "North Beach", pct: 68, count: "112 verified" },
  { name: "Palo Alto", pct: 57, count: "89 verified" },
  { name: "Oakland / Temescal", pct: 49, count: "74 verified" },
] as const;

export const PROVIDER_CATALOG = [
  {
    name: "Socratic Voice, Subtext & BYO-AI v2 Adapter",
    detail: "Projective interview + sanitized ChatGPT/Claude blind-spot distillation",
  },
  {
    name: "Latent Soulmate & 8D Bayesian Memory Engine",
    detail: "3-round A2A micro-date rehearsal, Kalman posteriors & global cohort solver",
  },
  {
    name: "Licensed SMS OTP Gateway (+1 & +86)",
    detail: "Rate-limited challenge issuance & keyed phone hashes",
  },
  {
    name: "18+ KYC Identity Verification",
    detail: "Signed webhook attestation · zero raw ID storage",
  },
  {
    name: "AA Per-Person Venue Payments (USD/CAD/CNY)",
    detail: "Idempotent checkout orders, signed webhooks & tiered refunds",
  },
  {
    name: "Safe Public Venues (10:00–21:30) & Check-In",
    detail: "DB-enforced public spaces & arrival code before in-person reveal",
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
    label: "Post-Date Mutual Chat & Daily Card",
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
    dates: [],
    venues: [],
    safety: [],
    users: [],
    flags: DEFAULT_FLAGS,
    auditLog: [],
    liveOverview: null,
    lastSyncedIso: null,
    loadingLive: false,
  };
}

export function createInitialAdminState(): AdminState {
  return {
    view: "overview",
    search: "",
    dateFilter: "ALL",
    dates: [
      {
        id: "DT-9412",
        time: "Sat · 6:30 PM PT",
        venue: "Ritual Coffee Roasters · The Mission",
        venueCategory: "public_cafe",
        isPublicSpace: true,
        safeHoursVerified: true,
        currency: "USD",
        shareUsd: "$38.00",
        status: "CONFIRMED",
      },
      {
        id: "DT-9418",
        time: "Sat · 7:00 PM PT",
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
        venue: "Andytown · Outer Sunset",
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
        name: "Ritual Coffee Roasters",
        hood: "The Mission, SF",
        category: "public_cafe",
        isPublicSpace: true,
        safeHoursWindow: SAFE_HOURS_WINDOW_LABEL,
        currency: "USD",
        priceUsd: 38,
        priceFormatted: "$38.00",
        packageName: "Pour-Over & Pastry for Two",
        dietary: ["Vegan", "Oat Milk"],
        active: true,
      },
      {
        id: "VN-02",
        name: "Blue Bottle Kiosk",
        hood: "Hayes Valley, SF",
        category: "public_cafe",
        isPublicSpace: true,
        safeHoursWindow: SAFE_HOURS_WINDOW_LABEL,
        currency: "USD",
        priceUsd: 42,
        priceFormatted: "$42.00",
        packageName: "Afternoon Espresso Tasting",
        dietary: ["Gluten-Free", "Vegan"],
        active: true,
      },
      {
        id: "VN-03",
        name: "SFMOMA Café 5",
        hood: "SoMa, SF",
        category: "museum_cafe",
        isPublicSpace: true,
        safeHoursWindow: SAFE_HOURS_WINDOW_LABEL,
        currency: "USD",
        priceUsd: 48,
        priceFormatted: "$48.00",
        packageName: "Artisan Bakery & Tea Table",
        dietary: ["Vegetarian", "Nut-Free"],
        active: true,
      },
      {
        id: "VN-04",
        name: "City Lights Bookstore Café",
        hood: "North Beach, SF",
        category: "bookstore_cafe",
        isPublicSpace: true,
        safeHoursWindow: SAFE_HOURS_WINDOW_LABEL,
        currency: "USD",
        priceUsd: 34,
        priceFormatted: "$34.00",
        packageName: "Classic Espresso & Tiramisu",
        dietary: ["Vegetarian"],
        active: true,
      },
      {
        id: "VN-05",
        name: "Fairmont Lobby Lounge",
        hood: "Vancouver, BC",
        category: "hotel_lounge",
        isPublicSpace: true,
        safeHoursWindow: SAFE_HOURS_WINDOW_LABEL,
        currency: "CAD",
        priceUsd: 44,
        priceFormatted: "CA$44.00",
        packageName: "Afternoon Tea Table for Two",
        dietary: ["Vegan", "Gluten-Free"],
        active: false,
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
        context: "DT-9380 · North Beach",
        reportedUserId: "USR-4819",
        status: "open",
        lastDecisionNote: null,
      },
      {
        id: "SF-299",
        category: "fake_identity",
        risk: riskOf("fake_identity"),
        context: "USR-4821 · KYC escalation",
        reportedUserId: "USR-4821",
        status: "actioned",
        lastDecisionNote: "Held pending Stripe Identity verification retry",
      },
    ],
    users: [
      {
        id: "USR-APPLE-REVIEW",
        maskedPhone: "+1 (415) ***-0000",
        kycVerified: true,
        accountStatus: "active",
        completedDates: 2,
        note: "App Review Demo",
      },
      {
        id: "USR-4812",
        maskedPhone: "+1 (415) ***-8821",
        kycVerified: true,
        accountStatus: "paused",
        completedDates: 4,
        note: "Auto-held by SF-308",
      },
      {
        id: "USR-4819",
        maskedPhone: "+1 (650) ***-3104",
        kycVerified: true,
        accountStatus: "paused",
        completedDates: 3,
        note: "",
      },
      {
        id: "USR-4821",
        maskedPhone: "+1 (510) ***-9042",
        kycVerified: false,
        accountStatus: "pending",
        completedDates: 0,
        note: "",
      },
    ],
    flags: DEFAULT_FLAGS,
    auditLog: [],
    liveOverview: null,
    lastSyncedIso: null,
    loadingLive: false,
  };
}

function mapWireDate(item: AdminDateWireItem): AdminDateRow {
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

function mapWireVenue(item: AdminVenueWireItem): AdminVenueRow {
  const hoodLabel =
    item.neighborhood !== undefined && item.neighborhood !== null && item.neighborhood.trim() !== ""
      ? `${item.neighborhood} · ${item.region}`
      : item.region;
  const safeWindow = (item.safe_hours_window ?? SAFE_HOURS_WINDOW_LABEL).replace("-", "–");
  return {
    id: item.id,
    name: item.name,
    hood: hoodLabel,
    category: item.category ?? "public_cafe",
    isPublicSpace: item.is_public_space ?? true,
    safeHoursWindow: safeWindow,
    currency: item.currency,
    priceUsd: Math.round(item.amount_minor / 100),
    priceFormatted: formatMinorCurrency(item.amount_minor, item.currency),
    packageName: `${String(item.scheduled_dates_count)} scheduled date(s)`,
    dietary: [`status:${item.status}`],
    active: item.active,
    venueStatus: item.status,
    scheduledDatesCount: item.scheduled_dates_count,
  };
}

function mapWireReport(item: AdminReportWireItem): AdminSafetyRow {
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

export function hydrateFromLiveSnapshot(
  state: AdminState,
  snapshot: AdminLiveSnapshot,
): AdminState {
  // Build privacy-safe pseudonymous user summary rows from reports & dates so
  // operators can inspect hold/suspension state without raw phone numbers or PII.
  const seenSubjects = new Map<string, AdminUserRow>();
  for (const r of snapshot.reports) {
    const accountStatus: AccountStatus = r.effect.account_suspended
      ? "suspended"
      : r.effect.match_hold_active
        ? "paused"
        : "active";
    seenSubjects.set(r.subject_ref, {
      id: r.subject_ref,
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
          maskedPhone: "REDACTED (Pseudonymous Ref)",
          kycVerified: true,
          accountStatus: "active",
          completedDates: d.checkins.revealed ? 1 : 0,
          note: `Date ${d.id.slice(0, 8)}`,
        });
      }
    }
  }

  return {
    ...state,
    dates: snapshot.dates.map(mapWireDate),
    venues: snapshot.venues.map(mapWireVenue),
    safety: snapshot.reports.map(mapWireReport),
    users: Array.from(seenSubjects.values()),
    liveOverview: snapshot.overview,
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
        title: venue.active ? "Pause Partner Venue" : "Activate Partner Venue",
        targetId: venue.id,
        impact: venue.active
          ? `Removes ${venue.name} from new A2A date slot proposals until reactivated.`
          : `Restores ${venue.name} (${venue.priceFormatted ?? `$${String(venue.priceUsd)}`} AA) to active venue matching.`,
        critical: false,
        requiredToken: null,
        confirmButtonLabel: venue.active ? "Pause Venue" : "Activate Venue",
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
      return {
        title: isSuspend
          ? "Suspend Member Account"
          : command.nextStatus === "paused"
            ? "Pause Member Matching"
            : "Resume Member Matching",
        targetId: user.id,
        impact: `Updates ${user.id} (${user.maskedPhone}) from "${user.accountStatus}" to "${command.nextStatus}".`,
        critical: isSuspend,
        requiredToken: isSuspend ? user.id : null,
        confirmButtonLabel: `Set ${command.nextStatus.toUpperCase()}`,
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
      const nextVenues = state.venues.map((v) =>
        v.id === venueId ? { ...v, active: nextActive } : v,
      );
      const entry: OpsAuditEntry = {
        id: auditId,
        timestampIso: input.nowIso,
        operatorId: input.operatorId,
        action: nextActive ? "venue.activate" : "venue.pause",
        targetId: venueId,
        summary: `${venue.name} -> ${nextActive ? "ACTIVE" : "PAUSED"}`,
        reason: trimmedReason,
      };
      return {
        ok: true,
        state: { ...state, venues: nextVenues, auditLog: [entry, ...state.auditLog] },
        toast: `${venue.name} ${nextActive ? "activated" : "paused"}`,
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
              u.id === ticket.reportedUserId ? { ...u, accountStatus: nextUserStatus } : u,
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
        u.id === userId ? { ...u, accountStatus: nextStatus } : u,
      );
      const entry: OpsAuditEntry = {
        id: auditId,
        timestampIso: input.nowIso,
        operatorId: input.operatorId,
        action: `user.${nextStatus}`,
        targetId: userId,
        summary: `${user.accountStatus} -> ${nextStatus}`,
        reason: trimmedReason,
      };
      return {
        ok: true,
        state: { ...state, users: nextUsers, auditLog: [entry, ...state.auditLog] },
        toast: `${userId} status updated to ${nextStatus}`,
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
  readonly hood: string;
  readonly priceUsd: number;
  readonly currency?: string;
  readonly category?: SafeVenueCategory;
  readonly packageName: string;
  readonly dietaryRaw: string;
  readonly operatorId: string;
  readonly nowIso: string;
}

function isSafeVenueCategory(value: string | undefined): value is SafeVenueCategory {
  return value !== undefined && (SAFE_VENUE_CATEGORIES as readonly string[]).includes(value);
}

export function addPartnerVenue(state: AdminState, input: AddVenueInput): ApplyOpsOutcome {
  const name = input.name.trim();
  const hood = input.hood.trim();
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
  const created: AdminVenueRow = {
    id: venueId,
    name,
    hood,
    category,
    isPublicSpace: true,
    safeHoursWindow: SAFE_HOURS_WINDOW_LABEL,
    currency,
    priceUsd: roundedMajor,
    priceFormatted,
    packageName: packageName !== "" ? packageName.slice(0, 100) : "Curated Table for Two",
    dietary,
    active: true,
  };

  const auditId = `AUD-${String(state.auditLog.length + 1).padStart(4, "0")}`;
  const entry: OpsAuditEntry = {
    id: auditId,
    timestampIso: input.nowIso,
    operatorId: input.operatorId,
    action: "venue.create",
    targetId: venueId,
    summary: `Added ${name} (${hood}, ${safeVenueCategoryLabel(category)}) at ${priceFormatted} AA`,
    reason: "Partner venue onboarding (verified public space, 10:00–21:30)",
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
