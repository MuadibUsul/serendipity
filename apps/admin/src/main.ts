import { assertNever } from "@serendipity/domain";

import { AdminApiClient, AdminApiError } from "./api.js";
import type { ApiReadinessPayload } from "./api.js";
import {
  clearOperatorSession,
  loadOperatorSession,
  maskOperatorId,
  saveOperatorSession,
  scrubPersistentStorage,
  startIdleWatch,
} from "./auth.js";
import type { IdleWatchHandle, OperatorSession, StorageLike } from "./auth.js";
import { resolveAdminConfig, validateApiBaseUrl } from "./config.js";
import type { AdminConfig, AdminRuntimeOverrides } from "./config.js";
import { el, replaceContent, svgEl } from "./dom.js";
import {
  ADMIN_VIEWS,
  DATE_FILTER_OPTIONS,
  NEIGHBORHOOD_BALANCE,
  PROVIDER_CATALOG,
  SAFE_HOURS_WINDOW_LABEL,
  WEEKLY_DATES_SERIES,
  addPartnerVenue,
  appendAuditEntry,
  applyOpsCommand,
  createEmptyLiveAdminState,
  createInitialAdminState,
  describeConfirmation,
  formatAuditLogCsv,
  formatMinorCurrency,
  formatUtcTimestamp,
  hydrateFromLiveSnapshot,
  isTerminalDateState,
  safeVenueCategoryLabel,
  validateConfirmationGates,
} from "./state.js";
import type {
  AccountStatus,
  AdminState,
  AdminView,
  DateFilter,
  DateState,
  ReportState,
  SafeVenueCategory,
  SensitiveOpsCommand,
} from "./state.js";

const THEME_KEY = "serendipity.admin.theme";
const AUTO_REFRESH_INTERVAL_MS = 30_000;

declare global {
  interface Window {
    __SERENDIP_ADMIN_CONFIG__?: AdminRuntimeOverrides;
    __SERENDIP_ADMIN_NO_AUTOBOOT__?: boolean;
  }
}

const VIEW_TITLES: Readonly<Record<AdminView, string>> = {
  overview: "Overview",
  dates: "Dates & Invitations",
  venues: "Partner Venues",
  safety: "Trust & Safety Queue",
  users: "Users (Privacy-Safe)",
  system: "API Readiness & Shift Audit",
};

function isAdminView(value: string | null): value is AdminView {
  return value !== null && (ADMIN_VIEWS as readonly string[]).includes(value);
}

function isDateFilter(value: string | null): value is DateFilter {
  return value !== null && (DATE_FILTER_OPTIONS as readonly string[]).includes(value);
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

function dateStateBadge(status: DateState): HTMLElement {
  switch (status) {
    case "CONFIRMED":
    case "BOTH_CHECKED_IN":
    case "REVEALED":
    case "COMPLETED":
    case "CLOSED":
      return el("span", { className: "badge badge--ok", text: status });
    case "INVITED":
    case "BOTH_ACCEPTED":
    case "BOTH_PAID":
    case "VENUE_RESERVED":
    case "CHECKIN_PARTIAL":
    case "POST_DATE_FEEDBACK":
      return el("span", { className: "badge badge--accent", text: status });
    case "DRAFT":
    case "ELIGIBLE":
    case "PAYMENT_PENDING":
    case "NO_SHOW_UNDER_REVIEW":
    case "PARTIAL_REFUND":
      return el("span", { className: "badge badge--warn", text: status });
    case "EXPIRED":
    case "CANCELLED_BEFORE_PAYMENT":
    case "CANCELLED_REFUND_PENDING":
    case "SAFETY_HOLD":
    case "VENUE_UNAVAILABLE":
    case "DISPUTED":
      return el("span", { className: "badge badge--danger", text: status });
    default:
      return assertNever(status);
  }
}

function reportStateBadge(
  status: ReportState,
  reviewStage?: "open" | "under_review" | "resolved",
): HTMLElement {
  if (status === "open" && reviewStage === "under_review") {
    return el("span", { className: "badge badge--warn", text: "UNDER_REVIEW" });
  }
  switch (status) {
    case "open":
      return el("span", { className: "badge badge--danger", text: "OPEN" });
    case "actioned":
      return el("span", { className: "badge badge--warn", text: "ACTIONED" });
    case "dismissed":
      return el("span", { className: "badge badge--neutral", text: "DISMISSED" });
    case "overturned":
      return el("span", { className: "badge badge--ok", text: "OVERTURNED" });
    default:
      return assertNever(status);
  }
}

function accountStatusBadge(status: AccountStatus): HTMLElement {
  switch (status) {
    case "active":
      return el("span", { className: "badge badge--ok", text: "ACTIVE" });
    case "pending":
      return el("span", { className: "badge badge--warn", text: "PENDING" });
    case "paused":
      return el("span", { className: "badge badge--accent", text: "PAUSED" });
    case "suspended":
      return el("span", { className: "badge badge--danger", text: "SUSPENDED" });
    case "deleted":
      return el("span", { className: "badge badge--neutral", text: "DELETED" });
    default:
      return assertNever(status);
  }
}

function safeStorage(kind: "local" | "session"): StorageLike | null {
  try {
    return kind === "local" ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

function downloadBlob(filename: string, mimeType: string, content: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = el("a", {
    attrs: {
      href: url,
      download: filename,
    },
  });
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export interface AdminConsoleController {
  getState(): AdminState;
  getSession(): OperatorSession | null;
  getConfig(): AdminConfig;
  refreshLive(): Promise<void>;
  destroy(): void;
}

export interface BootOptions {
  readonly fetchImpl?: typeof fetch;
  readonly locationOverride?: { readonly protocol: string; readonly hostname: string };
  readonly envOverride?: Readonly<Record<string, string | undefined>>;
  readonly runtimeOverrides?: AdminRuntimeOverrides;
  readonly autoProbeOnUnlock?: boolean;
  readonly autoRefreshIntervalMs?: number;
}

export function initAdminConsole(options?: BootOptions): AdminConsoleController {
  const localStore = safeStorage("local");
  const sessionStore = safeStorage("session");
  scrubPersistentStorage(localStore);

  const pageLoc = options?.locationOverride ?? {
    protocol: window.location.protocol,
    hostname: window.location.hostname,
  };
  const viteEnv: Readonly<Record<string, string | undefined>> =
    options?.envOverride ?? import.meta.env;
  const config = resolveAdminConfig(
    viteEnv,
    pageLoc,
    options?.runtimeOverrides ?? window.__SERENDIP_ADMIN_CONFIG__,
  );

  let activeApiBaseUrl = config.apiBaseUrl;
  let session: OperatorSession | null = loadOperatorSession(
    sessionStore,
    Date.now(),
    config.isLoopbackHost,
  );
  let state: AdminState =
    session?.mode === "dev_preview" ? createInitialAdminState() : createEmptyLiveAdminState();

  let idleWatch: IdleWatchHandle | null = null;
  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  let otpCooldownTimer: ReturnType<typeof setInterval> | null = null;
  let autoRefreshTimer: ReturnType<typeof setInterval> | null = null;
  let autoRefreshEnabled = false;
  let pendingUpdateOnVisibilityReturn = false;
  let pendingCommand: SensitiveOpsCommand | null = null;
  let confirmInFlight = false;
  let probeInFlight = false;
  let activeSyncPromise: Promise<void> | null = null;
  let queuedResync = false;
  let mutationEpoch = 0;
  let lastFocusBeforeModal: HTMLElement | null = null;
  let cleanupKeydown: (() => void) | null = null;

  function announceForScreenReader(message: string): void {
    const region = document.getElementById("sr-announcer");
    if (region !== null) {
      region.textContent = message;
    }
  }

  const updateSession = (next: OperatorSession | null): void => {
    session = next;
    if (next === null) {
      clearOperatorSession(sessionStore);
      stopAutoRefresh();
      if (idleWatch !== null) {
        idleWatch.dispose();
        idleWatch = null;
      }
    } else {
      saveOperatorSession(sessionStore, next);
      idleWatch ??= startIdleWatch(window, () => {
        void handleSignOut("Session locked after 15 minutes of inactivity.");
      });
    }
    syncAuthGate();
  };

  const apiClient = new AdminApiClient({
    getBaseUrl: () => activeApiBaseUrl,
    getSession: () => session,
    onSessionUpdated: updateSession,
    ...(options?.fetchImpl !== undefined ? { fetchImpl: options.fetchImpl } : {}),
  });

  function showToast(message: string): void {
    announceForScreenReader(message);
    const toast = document.getElementById("toast");
    if (toast === null) return;
    toast.textContent = message;
    toast.hidden = false;
    if (toastTimer !== null) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.hidden = true;
    }, 3200);
  }

  function setAuthError(message: string | null): void {
    const box = document.getElementById("auth-error");
    if (box === null) return;
    if (message === null || message === "") {
      box.textContent = "";
      box.hidden = true;
    } else {
      box.textContent = message;
      box.hidden = false;
      announceForScreenReader(message);
    }
  }

  function setApiBanner(message: string | null): void {
    const banner = document.getElementById("api-banner");
    const text = document.getElementById("api-banner-text");
    if (banner === null || text === null) return;
    if (message === null || message === "") {
      text.textContent = "";
      banner.hidden = true;
    } else {
      text.textContent = message;
      banner.hidden = false;
    }
  }

  function syncAuthGate(): void {
    const gate = document.getElementById("auth-gate");
    const shell = document.getElementById("app-shell");
    const envPill = document.getElementById("auth-env-pill");
    const devWrap = document.getElementById("auth-dev-preview-wrap");
    const opBadge = document.getElementById("operator-badge");
    const datasetBadge = document.getElementById("dataset-mode-badge");
    const addVenueBtn = document.getElementById("open-venue-modal");
    const refreshBtn = document.getElementById("refresh-live-btn");
    const autoBtn = document.getElementById("auto-refresh-toggle");

    if (envPill !== null) {
      envPill.textContent = `${config.appEnv.toUpperCase()} · ${activeApiBaseUrl}`;
    }
    if (devWrap !== null) {
      devWrap.hidden = !config.isLoopbackHost;
    }

    const authenticated = session !== null;
    if (gate !== null) gate.hidden = authenticated;
    if (shell !== null) shell.hidden = !authenticated;

    if (authenticated && session !== null) {
      const isDevPreview = session.mode === "dev_preview";
      if (opBadge !== null) {
        opBadge.textContent = `op:${maskOperatorId(session.operatorId)}`;
      }
      if (datasetBadge !== null) {
        if (isDevPreview) {
          datasetBadge.textContent = "Offline Loopback Demo · Audited";
        } else if (state.lastSyncedIso !== null) {
          datasetBadge.textContent = `Live RBAC · ${formatUtcTimestamp(state.lastSyncedIso)}`;
        } else {
          datasetBadge.textContent = "Live RBAC · Syncing…";
        }
      }
      if (addVenueBtn !== null) {
        addVenueBtn.hidden = !isDevPreview;
      }
      if (refreshBtn instanceof HTMLButtonElement) {
        refreshBtn.hidden = isDevPreview;
      }
      if (autoBtn instanceof HTMLButtonElement) {
        autoBtn.hidden = isDevPreview;
      }
    }
  }

  function renderExternalLinks(): void {
    const container = document.getElementById("sidebar-external-links");
    if (container === null) return;
    const links: HTMLElement[] = [];
    if (config.publicWebsiteUrl !== null) {
      links.push(
        el("a", {
          className: "sidebar-link",
          text: "Open Public Website ↗",
          attrs: {
            href: config.publicWebsiteUrl,
            target: "_blank",
            rel: "noopener noreferrer",
          },
        }),
      );
    }
    if (config.mobilePreviewUrl !== null) {
      links.push(
        el("a", {
          className: "sidebar-link",
          text: "Open Mobile Preview ↗",
          attrs: {
            href: config.mobilePreviewUrl,
            target: "_blank",
            rel: "noopener noreferrer",
          },
        }),
      );
    }
    replaceContent(container, links);
  }

  function matchesSearch(haystack: string): boolean {
    if (state.search === "") return true;
    return haystack.toLowerCase().includes(state.search.toLowerCase());
  }

  function renderClearFiltersButton(label: string, onReset: () => void): HTMLButtonElement {
    const btn = el("button", {
      className: "btn btn--ghost btn--sm",
      text: label,
      attrs: { type: "button" },
    });
    btn.addEventListener("click", onReset);
    return btn;
  }

  function renderOverview(): void {
    const live = state.liveOverview;
    const kpiGrid = document.getElementById("kpi-grid");

    if (kpiGrid !== null) {
      const kpis =
        live !== null
          ? [
              {
                label: "Verified / Total Members",
                value: `${String(live.users.verified)} / ${String(live.users.total)}`,
                delta: `${String(live.users.active)} active · ${String(live.users.paused)} paused · ${String(live.users.suspended)} suspended`,
              },
              {
                label: "Active Dates Pipeline",
                value: String(live.active_dates_total),
                delta: `${String(state.dates.length)} loaded operational records`,
              },
              {
                label: "Open Safety Reports",
                value: String(live.safety_reports.open),
                delta: `${String(live.safety_reports.high_risk_open)} P0 high-risk · ${String(live.safety_reports.under_review)} under review`,
              },
              {
                label: "Resolved Moderation",
                value: String(live.safety_reports.actioned + live.safety_reports.dismissed),
                delta: `${String(live.safety_reports.actioned)} actioned · ${String(live.safety_reports.overturned)} overturned`,
              },
              {
                label: "Paid AA Venue Orders",
                value: String(live.payments.paid_orders),
                delta: `${String(live.payments.pending_refunds)} pending refund(s)`,
              },
              {
                label: "Active Partner Venues",
                value: `${String(live.venues.active)} / ${String(live.venues.total)}`,
                delta: `DB ${live.readiness.checks.database ?? "ok"} · ${String(live.readiness.migrations.pending)} pending mig.`,
              },
              ...(live.soulmate_intelligence !== undefined
                ? [
                    {
                      label: "Bayesian Memory Vaults",
                      value: String(live.soulmate_intelligence.memory_profiles_active),
                      delta: `${String(live.soulmate_intelligence.episodic_outcomes_total)} episodic outcomes · ${String(live.soulmate_intelligence.preference_divergences_detected)} Soul Mirror shifts`,
                    },
                  ]
                : []),
            ]
          : (() => {
              const openSafety = state.safety.filter((s) => s.status === "open").length;
              const activeDates = state.dates.filter(
                (d) =>
                  d.status === "CONFIRMED" ||
                  d.status === "CHECKIN_PARTIAL" ||
                  d.status === "BOTH_CHECKED_IN" ||
                  d.status === "REVEALED",
              ).length;
              const activeVenues = state.venues.filter((v) => v.active).length;
              return [
                { label: "Verified Members", value: "1,284", delta: "+18% vs prior 7d" },
                { label: "Voice Interviews (7d)", value: "412", delta: "94% completion" },
                {
                  label: "Active Dates Pipeline",
                  value: String(activeDates),
                  delta: `${String(state.dates.length)} in queue`,
                },
                {
                  label: "Active Partner Venues",
                  value: String(activeVenues),
                  delta: `${String(state.venues.length)} onboarded`,
                },
                { label: "Weekly AA GMV (USD)", value: "$9,840", delta: "0 chargebacks" },
                {
                  label: "Open Safety Reports",
                  value: String(openSafety),
                  delta: openSafety === 0 ? "Queue clear" : "High-risk SLA < 2h",
                },
              ];
            })();

      replaceContent(
        kpiGrid,
        kpis.map((k) =>
          el("article", { className: "kpi-card glass" }, [
            el("span", { className: "kpi-label", text: k.label }),
            el("span", { className: "kpi-value", text: k.value }),
            el("span", { className: "kpi-delta", text: k.delta }),
          ]),
        ),
      );
    }

    const chart = document.getElementById("weekly-chart");
    if (chart !== null) {
      const series: readonly { readonly day: string; readonly dates: number }[] =
        live !== null
          ? [
              { day: "INV", dates: live.dates_by_state["INVITED"] ?? 0 },
              { day: "PAY", dates: live.dates_by_state["PAYMENT_PENDING"] ?? 0 },
              { day: "CNF", dates: live.dates_by_state["CONFIRMED"] ?? 0 },
              { day: "CHK", dates: live.dates_by_state["CHECKIN_PARTIAL"] ?? 0 },
              { day: "REV", dates: live.dates_by_state["REVEALED"] ?? 0 },
              { day: "HLD", dates: live.dates_by_state["SAFETY_HOLD"] ?? 0 },
              { day: "RFD", dates: live.dates_by_state["CANCELLED_REFUND_PENDING"] ?? 0 },
            ]
          : WEEKLY_DATES_SERIES;

      const maxVal = Math.max(...series.map((d) => d.dates), 1);
      const trackHeight = 120;
      replaceContent(
        chart,
        series.map((d) => {
          const fillHeight =
            d.dates === 0 ? 3 : Math.max(6, Math.round((d.dates / maxVal) * trackHeight));
          const fillY = trackHeight - fillHeight;
          const svg = svgEl(
            "svg",
            {
              class: "bar-svg",
              viewBox: `0 0 32 ${String(trackHeight)}`,
              "aria-hidden": "true",
            },
            [
              svgEl("rect", {
                class: "bar-track-rect",
                x: "2",
                y: "0",
                width: "28",
                height: String(trackHeight),
                rx: "10",
              }),
              svgEl("rect", {
                class: "bar-fill-rect",
                x: "2",
                y: String(fillY),
                width: "28",
                height: String(fillHeight),
                rx: "10",
              }),
            ],
          );
          return el("div", { className: "bar-col" }, [
            el("span", { className: "bar-val", text: String(d.dates) }),
            svg,
            el("span", { className: "bar-day", text: d.day }),
          ]);
        }),
      );
    }

    const hoodList = document.getElementById("hood-list");
    if (hoodList !== null) {
      const balanceRows =
        live !== null && state.venues.length > 0
          ? state.venues.slice(0, 5).map((v) => {
              const count = v.scheduledDatesCount ?? 0;
              const pct = Math.min(100, Math.max(12, count * 20));
              return {
                name: `${v.name} (${v.hood})`,
                pct,
                count: `${String(count)} scheduled · ${v.active ? "active" : "inactive"}`,
              };
            })
          : NEIGHBORHOOD_BALANCE;

      replaceContent(
        hoodList,
        balanceRows.map((h) =>
          el("div", { className: "hood-row" }, [
            el("div", { className: "hood-meta" }, [
              el("strong", { text: h.name }),
              el("span", { className: "muted", text: h.count }),
            ]),
            el("progress", {
              className: "hood-progress",
              attrs: {
                max: "100",
                value: String(h.pct),
                "aria-label": `${h.name} utilization ${String(h.pct)}%`,
              },
            }),
          ]),
        ),
      );
    }
  }

  function renderDates(): void {
    const tbody = document.getElementById("dates-tbody");
    const emptyBox = document.getElementById("dates-empty");
    if (tbody === null) return;

    const isLiveMode = session?.mode !== "dev_preview";
    const rows = state.dates.filter(
      (d) =>
        (state.dateFilter === "ALL" || d.status === state.dateFilter) &&
        matchesSearch(
          `${d.id} ${d.venue} ${d.status} ${d.time} ${d.partiesSummary ?? ""} ${d.progressSummary ?? ""}`,
        ),
    );

    replaceContent(
      tbody,
      rows.map((d) => {
        const actions: HTMLElement[] = [];
        if (isLiveMode) {
          if (!isTerminalDateState(d.status)) {
            actions.push(
              makeCommandButton("Force-Majeure 100% Refund", "btn btn--danger btn--sm", {
                kind: "date_action",
                dateId: d.id,
                action: "force_majeure",
              }),
            );
          }
        } else {
          if (d.status === "INVITED" || d.status === "PAYMENT_PENDING") {
            actions.push(
              makeCommandButton("Confirm Slot", "btn btn--ghost btn--sm", {
                kind: "date_action",
                dateId: d.id,
                action: "confirm_venue",
              }),
            );
          }
          if (
            d.status === "CONFIRMED" ||
            d.status === "CHECKIN_PARTIAL" ||
            d.status === "BOTH_CHECKED_IN"
          ) {
            actions.push(
              makeCommandButton("Safety Hold", "btn btn--ghost btn--sm", {
                kind: "date_action",
                dateId: d.id,
                action: "place_safety_hold",
              }),
            );
          }
          if (!isTerminalDateState(d.status) && d.status !== "REVEALED") {
            actions.push(
              makeCommandButton("Refund & Cancel", "btn btn--danger btn--sm", {
                kind: "date_action",
                dateId: d.id,
                action: "cancel_and_refund",
              }),
            );
          }
        }

        if (actions.length === 0) {
          actions.push(el("span", { className: "muted", text: "Finalized" }));
        }

        const venueChildren: (HTMLElement | string)[] = [el("div", { text: d.venue })];
        if (d.partiesSummary !== undefined || d.progressSummary !== undefined) {
          venueChildren.push(
            el("div", {
              className: "muted",
              text: [d.partiesSummary, d.progressSummary].filter(Boolean).join(" · "),
            }),
          );
        }

        const safetyBadges: HTMLElement[] = [
          d.isPublicSpace
            ? el("span", {
                className: "badge badge--ok",
                text: `${safeVenueCategoryLabel(d.venueCategory)} · Public ✓`,
              })
            : el("span", {
                className: "badge badge--danger",
                text: "UNVERIFIED SPACE",
              }),
          d.safeHoursVerified
            ? el("span", {
                className: "badge badge--ok",
                text: `${SAFE_HOURS_WINDOW_LABEL} Safe ✓`,
              })
            : el("span", {
                className: "badge badge--danger",
                text: "OUTSIDE SAFE HOURS",
              }),
        ];

        return el("tr", undefined, [
          el("td", undefined, [el("strong", { text: d.id })]),
          el("td", { text: d.time }),
          el("td", undefined, venueChildren),
          el("td", undefined, [el("div", { className: "tag-row" }, safetyBadges)]),
          el("td", { text: d.shareUsd }),
          el("td", undefined, [dateStateBadge(d.status)]),
          el("td", undefined, [el("div", { className: "actions-cell" }, actions)]),
        ]);
      }),
    );

    if (emptyBox !== null) {
      if (rows.length === 0) {
        emptyBox.hidden = false;
        replaceContent(emptyBox, [
          el("span", {
            text: state.loadingLive
              ? "Loading live dates from /v1/admin/dates…"
              : "No date records match the active filter or search query.",
          }),
          ...(state.search !== "" || state.dateFilter !== "ALL"
            ? [
                renderClearFiltersButton("Reset Filters", () => {
                  resetSearchAndDateFilter();
                }),
              ]
            : []),
        ]);
      } else {
        emptyBox.hidden = true;
        emptyBox.replaceChildren();
      }
    }
  }

  function renderVenues(): void {
    const grid = document.getElementById("venue-grid");
    const emptyBox = document.getElementById("venues-empty");
    if (grid === null) return;

    const isLiveMode = session?.mode !== "dev_preview";
    const list = state.venues.filter((v) =>
      matchesSearch(`${v.id} ${v.name} ${v.hood} ${v.packageName} ${v.dietary.join(" ")}`),
    );

    replaceContent(
      grid,
      list.map((v) =>
        el("article", { className: "venue-card glass" }, [
          el("div", { className: "venue-top" }, [
            el("div", undefined, [
              el("div", { className: "venue-name", text: v.name }),
              el("div", { className: "muted", text: v.hood }),
            ]),
            el("div", {
              className: "venue-price",
              text: v.priceFormatted ?? formatMinorCurrency(v.priceUsd * 100, v.currency),
            }),
          ]),
          el("div", { className: "muted", text: v.packageName }),
          el("div", { className: "tag-row" }, [
            el("span", {
              className: v.isPublicSpace ? "badge badge--ok" : "badge badge--danger",
              text: v.isPublicSpace
                ? `${safeVenueCategoryLabel(v.category)} · Public ✓`
                : "UNVERIFIED SPACE",
            }),
            el("span", {
              className: "badge badge--ok",
              text: `Safe ${v.safeHoursWindow} ✓`,
            }),
            ...v.dietary.map((tag) => el("span", { className: "badge badge--neutral", text: tag })),
          ]),
          el("div", { className: "venue-footer" }, [
            v.active
              ? el("span", { className: "badge badge--ok", text: "Active" })
              : el("span", { className: "badge badge--neutral", text: "Inactive" }),
            isLiveMode
              ? el("span", { className: "muted", text: v.id })
              : makeCommandButton(
                  v.active ? "Pause Venue" : "Activate Venue",
                  "btn btn--ghost btn--sm",
                  {
                    kind: "venue_toggle",
                    venueId: v.id,
                  },
                ),
          ]),
        ]),
      ),
    );

    if (emptyBox !== null) {
      if (list.length === 0) {
        emptyBox.hidden = false;
        replaceContent(emptyBox, [
          el("span", {
            text: state.loadingLive
              ? "Loading partner venues from /v1/admin/venues…"
              : "No partner venues match your search.",
          }),
          ...(state.search !== ""
            ? [
                renderClearFiltersButton("Clear Search", () => {
                  resetSearchAndDateFilter();
                }),
              ]
            : []),
        ]);
      } else {
        emptyBox.hidden = true;
        emptyBox.replaceChildren();
      }
    }
  }

  function renderSafety(): void {
    const tbody = document.getElementById("safety-tbody");
    const emptyBox = document.getElementById("safety-empty");
    if (tbody === null) return;

    const list = state.safety.filter((s) =>
      matchesSearch(`${s.id} ${s.category} ${s.risk} ${s.context} ${s.reportedUserId} ${s.status}`),
    );

    replaceContent(
      tbody,
      list.map((s) => {
        const actions: HTMLElement[] = [];
        if (s.status === "open") {
          actions.push(
            makeCommandButton("Uphold & Suspend", "btn btn--danger btn--sm", {
              kind: "safety_decision",
              ticketId: s.id,
              decision: "uphold",
            }),
          );
          if (s.reviewStage !== "under_review") {
            actions.push(
              makeCommandButton("Under Review", "btn btn--ghost btn--sm", {
                kind: "safety_decision",
                ticketId: s.id,
                decision: "under_review",
              }),
            );
          }
          actions.push(
            makeCommandButton("Warn", "btn btn--ghost btn--sm", {
              kind: "safety_decision",
              ticketId: s.id,
              decision: "warn",
            }),
            makeCommandButton("Dismiss", "btn btn--ghost btn--sm", {
              kind: "safety_decision",
              ticketId: s.id,
              decision: "dismiss",
            }),
          );
        } else if (s.status === "actioned") {
          actions.push(
            makeCommandButton("Overturn Appeal", "btn btn--ghost btn--sm", {
              kind: "safety_decision",
              ticketId: s.id,
              decision: "overturn_appeal",
            }),
          );
        } else {
          actions.push(el("span", { className: "muted", text: "Closed" }));
        }

        return el("tr", undefined, [
          el("td", undefined, [el("strong", { text: s.id })]),
          el("td", undefined, [
            el("span", {
              className: s.risk === "high" ? "badge badge--danger" : "badge badge--warn",
              text: s.risk === "high" ? "P0 High Risk" : "P1 Standard",
            }),
          ]),
          el("td", { text: s.category }),
          el("td", { text: `${s.context} (subject:${s.reportedUserId})` }),
          el("td", undefined, [reportStateBadge(s.status, s.reviewStage)]),
          el("td", undefined, [el("div", { className: "actions-cell" }, actions)]),
        ]);
      }),
    );

    if (emptyBox !== null) {
      if (list.length === 0) {
        emptyBox.hidden = false;
        replaceContent(emptyBox, [
          el("span", {
            text: state.loadingLive
              ? "Loading safety queue from /v1/admin/reports…"
              : "No open or historical safety tickets match your query.",
          }),
          ...(state.search !== ""
            ? [
                renderClearFiltersButton("Clear Search", () => {
                  resetSearchAndDateFilter();
                }),
              ]
            : []),
        ]);
      } else {
        emptyBox.hidden = true;
        emptyBox.replaceChildren();
      }
    }
  }

  function renderUsers(): void {
    const tbody = document.getElementById("users-tbody");
    const emptyBox = document.getElementById("users-empty");
    if (tbody === null) return;

    const isLiveMode = session?.mode !== "dev_preview";
    const list = state.users.filter((u) =>
      matchesSearch(`${u.id} ${u.maskedPhone} ${u.accountStatus} ${u.note}`),
    );

    replaceContent(
      tbody,
      list.map((u) => {
        const actions: HTMLElement[] = [];
        if (isLiveMode) {
          actions.push(
            el("span", {
              className: "muted",
              text: "Managed via Safety Queue",
            }),
          );
        } else {
          if (u.accountStatus === "active") {
            actions.push(
              makeCommandButton("Pause Matching", "btn btn--ghost btn--sm", {
                kind: "user_status",
                userId: u.id,
                nextStatus: "paused",
              }),
            );
          } else if (u.accountStatus === "paused" || u.accountStatus === "suspended") {
            actions.push(
              makeCommandButton("Restore Active", "btn btn--ghost btn--sm", {
                kind: "user_status",
                userId: u.id,
                nextStatus: "active",
              }),
            );
          }
          if (u.accountStatus !== "suspended" && u.accountStatus !== "deleted") {
            actions.push(
              makeCommandButton("Suspend", "btn btn--danger btn--sm", {
                kind: "user_status",
                userId: u.id,
                nextStatus: "suspended",
              }),
            );
          }
        }

        return el("tr", undefined, [
          el("td", undefined, [
            el("strong", { text: u.id }),
            u.note !== "" ? el("span", { className: "badge badge--accent", text: u.note }) : null,
          ]),
          el("td", { text: u.maskedPhone }),
          el("td", undefined, [
            u.kycVerified
              ? el("span", { className: "badge badge--ok", text: "VERIFIED (18+)" })
              : el("span", { className: "badge badge--warn", text: "PENDING" }),
          ]),
          el("td", undefined, [accountStatusBadge(u.accountStatus)]),
          el("td", { text: String(u.completedDates) }),
          el("td", undefined, [el("div", { className: "actions-cell" }, actions)]),
        ]);
      }),
    );

    if (emptyBox !== null) {
      if (list.length === 0) {
        emptyBox.hidden = false;
        replaceContent(emptyBox, [
          el("span", {
            text: state.loadingLive
              ? "Loading pseudonymous member references…"
              : "No pseudonymous member references in active dates or reports yet.",
          }),
          ...(state.search !== ""
            ? [
                renderClearFiltersButton("Clear Search", () => {
                  resetSearchAndDateFilter();
                }),
              ]
            : []),
        ]);
      } else {
        emptyBox.hidden = true;
        emptyBox.replaceChildren();
      }
    }
  }

  function renderSystemAndAudit(): void {
    const providers = document.getElementById("provider-list");
    if (providers !== null) {
      replaceContent(
        providers,
        PROVIDER_CATALOG.map((p) =>
          el("div", { className: "setting-item" }, [
            el("div", undefined, [
              el("strong", { text: p.name }),
              el("span", { className: "muted", text: p.detail }),
            ]),
            el("span", { className: "badge badge--neutral", text: "Guarded" }),
          ]),
        ),
      );
    }

    const flags = document.getElementById("flag-list");
    if (flags !== null) {
      replaceContent(
        flags,
        state.flags.map((f) =>
          el("div", { className: "setting-item" }, [
            el("div", undefined, [
              el("strong", { text: f.label }),
              el("span", { className: "muted", text: f.key }),
            ]),
            makeCommandButton(
              f.enabled ? "Enabled" : "Disabled",
              f.enabled ? "btn btn--primary btn--sm" : "btn btn--ghost btn--sm",
              {
                kind: "flag_toggle",
                flagKey: f.key,
              },
            ),
          ]),
        ),
      );
    }

    const auditTbody = document.getElementById("audit-tbody");
    const auditEmpty = document.getElementById("audit-empty");
    if (auditTbody !== null) {
      replaceContent(
        auditTbody,
        state.auditLog.map((entry) =>
          el("tr", undefined, [
            el("td", undefined, [el("strong", { text: entry.id })]),
            el("td", { text: entry.timestampIso }),
            el("td", { text: maskOperatorId(entry.operatorId) }),
            el("td", { text: entry.action }),
            el("td", { text: entry.targetId }),
            el("td", {
              text:
                entry.traceId !== undefined
                  ? `${entry.summary} [trace:${entry.traceId}]`
                  : entry.summary,
            }),
            el("td", { text: entry.reason }),
          ]),
        ),
      );
    }
    if (auditEmpty !== null) {
      auditEmpty.hidden = state.auditLog.length > 0;
    }
  }

  function updateBadges(): void {
    const datesBadge = document.getElementById("badge-dates");
    const venuesBadge = document.getElementById("badge-venues");
    const safetyBadge = document.getElementById("badge-safety");
    const auditBadge = document.getElementById("badge-audit");
    if (datesBadge !== null) datesBadge.textContent = String(state.dates.length);
    if (venuesBadge !== null) venuesBadge.textContent = String(state.venues.length);
    if (safetyBadge !== null) {
      const openCount =
        state.liveOverview !== null
          ? state.liveOverview.safety_reports.open
          : state.safety.filter((s) => s.status === "open").length;
      safetyBadge.textContent = String(openCount);
    }
    if (auditBadge !== null) auditBadge.textContent = String(state.auditLog.length);
  }

  function renderAll(): void {
    syncAuthGate();
    updateBadges();
    renderOverview();
    renderDates();
    renderVenues();
    renderSafety();
    renderUsers();
    renderSystemAndAudit();
  }

  function switchView(view: AdminView): void {
    state = { ...state, view };
    const title = document.getElementById("view-title");
    if (title !== null) title.textContent = VIEW_TITLES[view];
    announceForScreenReader(`Switched to ${VIEW_TITLES[view]}`);

    document.querySelectorAll<HTMLButtonElement>(".nav-item").forEach((btn) => {
      const active = btn.getAttribute("data-view") === view;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll<HTMLElement>(".panel").forEach((panel) => {
      const active = panel.id === `view-${view}`;
      panel.hidden = !active;
      panel.classList.toggle("is-active", active);
    });
  }

  function resetSearchAndDateFilter(): void {
    state = { ...state, search: "", dateFilter: "ALL" };
    const searchInput = document.getElementById("global-search");
    if (searchInput instanceof HTMLInputElement) {
      searchInput.value = "";
    }
    document.querySelectorAll<HTMLButtonElement>("#date-filters .pill").forEach((pill) => {
      pill.classList.toggle("is-active", pill.getAttribute("data-status") === "ALL");
    });
    renderAll();
    announceForScreenReader("Cleared search and date filters.");
  }

  function makeCommandButton(
    label: string,
    className: string,
    command: SensitiveOpsCommand,
  ): HTMLButtonElement {
    const btn = el("button", {
      className,
      text: label,
      attrs: { type: "button" },
    });
    btn.addEventListener("click", () => {
      openConfirmModal(command, btn);
    });
    return btn;
  }

  function openConfirmModal(command: SensitiveOpsCommand, trigger: HTMLElement): void {
    const spec = describeConfirmation(state, command);
    if (spec === null) return;
    pendingCommand = command;
    lastFocusBeforeModal = trigger;

    const modal = document.getElementById("confirm-modal");
    const title = document.getElementById("confirm-modal-title");
    const badge = document.getElementById("confirm-severity-badge");
    const targetEl = document.getElementById("confirm-target-id");
    const impactEl = document.getElementById("confirm-impact-text");
    const reasonInput = document.getElementById("confirm-reason");
    const criticalBox = document.getElementById("confirm-critical-box");
    const tokenLabel = document.getElementById("confirm-token-label");
    const tokenInput = document.getElementById("confirm-token-input");
    const runbookCheck = document.getElementById("confirm-runbook-check");
    const errBox = document.getElementById("confirm-error");
    const submitBtn = document.getElementById("submit-confirm-modal");

    if (title !== null) title.textContent = spec.title;
    if (badge !== null) {
      badge.textContent = spec.critical ? "Critical Double-Check" : "Audited Action";
      badge.className = spec.critical ? "badge badge--danger" : "badge badge--warn";
    }
    if (targetEl !== null) targetEl.textContent = spec.targetId;
    if (impactEl !== null) impactEl.textContent = spec.impact;
    if (reasonInput instanceof HTMLTextAreaElement) reasonInput.value = "";
    if (criticalBox !== null) criticalBox.hidden = !spec.critical;
    if (tokenLabel !== null && spec.requiredToken !== null) {
      tokenLabel.textContent = `Type "${spec.requiredToken}" exactly to arm confirmation`;
    }
    if (tokenInput instanceof HTMLInputElement) {
      tokenInput.value = "";
      tokenInput.placeholder = spec.requiredToken ?? "";
    }
    if (runbookCheck instanceof HTMLInputElement) {
      runbookCheck.checked = false;
    }
    if (errBox !== null) {
      errBox.textContent = "";
      errBox.hidden = true;
    }
    if (submitBtn instanceof HTMLButtonElement) {
      submitBtn.textContent = spec.confirmButtonLabel;
      submitBtn.className = spec.critical ? "btn btn--danger" : "btn btn--primary";
      submitBtn.disabled = false;
    }

    if (modal !== null) {
      modal.hidden = false;
      if (reasonInput instanceof HTMLTextAreaElement) {
        reasonInput.focus();
      }
    }
  }

  function closeConfirmModal(): void {
    pendingCommand = null;
    confirmInFlight = false;
    const modal = document.getElementById("confirm-modal");
    if (modal !== null) modal.hidden = true;
    if (lastFocusBeforeModal !== null) {
      lastFocusBeforeModal.focus();
      lastFocusBeforeModal = null;
    }
  }

  function renderReadinessStatus(
    ok: boolean,
    label: string,
    payload: ApiReadinessPayload | null,
  ): void {
    const dot = document.getElementById("env-live-dot");
    const envText = document.getElementById("env-status-text");
    const pingText = document.getElementById("api-ping-result");
    const detail = document.getElementById("readiness-detail");

    if (dot !== null) {
      dot.className = ok ? "live-dot live-dot--ok" : "live-dot live-dot--warn";
    }
    if (envText !== null) {
      envText.textContent = ok
        ? `${config.appEnv.toUpperCase()} · API Ready (${activeApiBaseUrl})`
        : `${config.appEnv.toUpperCase()} · API Unreachable`;
    }
    if (pingText !== null) {
      pingText.textContent = label;
    }
    if (detail !== null) {
      if (payload === null) {
        detail.replaceChildren();
      } else {
        replaceContent(detail, [
          el("span", {
            className: payload.status === "ready" ? "badge badge--ok" : "badge badge--danger",
            text: `status:${payload.status}`,
          }),
          el("span", {
            className: "badge badge--neutral",
            text: `process:${payload.checks.process}`,
          }),
          ...(payload.checks.database !== undefined
            ? [
                el("span", {
                  className:
                    payload.checks.database === "ok" ? "badge badge--ok" : "badge badge--danger",
                  text: `db:${payload.checks.database}`,
                }),
              ]
            : []),
          el("span", {
            className: payload.migrations.pending === 0 ? "badge badge--ok" : "badge badge--warn",
            text: `pending_migrations:${String(payload.migrations.pending)}`,
          }),
        ]);
      }
    }
  }

  async function runSingleSync(userInitiated: boolean): Promise<void> {
    if (session === null || session.mode === "dev_preview") return;
    const epochAtStart = mutationEpoch;
    const refreshBtn = document.getElementById("refresh-live-btn");
    if (refreshBtn instanceof HTMLButtonElement) refreshBtn.disabled = true;

    if (state.lastSyncedIso === null) {
      state = { ...state, loadingLive: true };
      renderAll();
    }

    try {
      const snapshot = await apiClient.fetchDashboardSnapshot();
      // Never overwrite state if a newer mutation landed while this fetch was in flight.
      if (epochAtStart === mutationEpoch) {
        state = hydrateFromLiveSnapshot(state, snapshot);
        setApiBanner(null);
        renderReadinessStatus(
          snapshot.overview.readiness.status === "ready",
          `Live RBAC synced (${activeApiBaseUrl}/v1/admin/*)`,
          snapshot.overview.readiness,
        );
        renderAll();
        if (userInitiated) {
          showToast("Live operations dashboard refreshed.");
        }
      }
    } catch (error: unknown) {
      state = { ...state, loadingLive: false };
      renderAll();
      if (error instanceof AdminApiError) {
        if (error.status === 401 || error.status === 403) {
          setAuthError(error.message);
          return;
        }
        renderReadinessStatus(false, error.message, null);
        setApiBanner(error.message);
      } else {
        const fallback = `Unable to sync live /v1/admin/* endpoints from ${activeApiBaseUrl}.`;
        renderReadinessStatus(false, fallback, null);
        setApiBanner(fallback);
      }
    } finally {
      if (refreshBtn instanceof HTMLButtonElement) refreshBtn.disabled = false;
    }
  }

  const isLiveSession = (): boolean => session !== null && session.mode !== "dev_preview";

  async function refreshLiveDashboard(userInitiated: boolean): Promise<void> {
    if (!isLiveSession()) return;
    if (activeSyncPromise !== null) {
      queuedResync = true;
      await activeSyncPromise;
      return;
    }

    activeSyncPromise = (async (): Promise<void> => {
      try {
        await runSingleSync(userInitiated);
        while (queuedResync && isLiveSession()) {
          queuedResync = false;
          await runSingleSync(false);
        }
      } finally {
        activeSyncPromise = null;
      }
    })();

    await activeSyncPromise;
  }

  async function probeApiReadiness(showBannerOnFailure: boolean): Promise<void> {
    if (probeInFlight) return;
    const pingBtn = document.getElementById("ping-api-btn");
    const apiInput = document.getElementById("api-url-input");
    const pingResult = document.getElementById("api-ping-result");

    if (apiInput instanceof HTMLInputElement) {
      const check = validateApiBaseUrl(apiInput.value, pageLoc);
      if (!check.ok) {
        renderReadinessStatus(false, check.reason, null);
        if (showBannerOnFailure) setApiBanner(check.reason);
        return;
      }
      activeApiBaseUrl = check.normalized;
      apiInput.value = activeApiBaseUrl;
    }

    probeInFlight = true;
    if (pingBtn instanceof HTMLButtonElement) pingBtn.disabled = true;
    if (pingResult !== null) {
      pingResult.textContent = `Probing ${activeApiBaseUrl}/readyz …`;
    }

    try {
      const result = await apiClient.checkReadiness();
      if (result.ok) {
        setApiBanner(null);
        renderReadinessStatus(
          true,
          `Connected · HTTP ${String(result.httpStatus)} READY (${activeApiBaseUrl}/readyz)`,
          result.payload,
        );
      } else {
        const msg = `API responded with HTTP ${String(result.httpStatus)} (${result.payload?.status ?? "not_ready"}).`;
        renderReadinessStatus(false, msg, result.payload);
        if (showBannerOnFailure) setApiBanner(msg);
      }
    } catch (error: unknown) {
      const message =
        error instanceof AdminApiError
          ? error.message
          : `Unable to reach ${activeApiBaseUrl}/readyz.`;
      renderReadinessStatus(false, message, null);
      if (showBannerOnFailure) setApiBanner(message);
    } finally {
      probeInFlight = false;
      if (pingBtn instanceof HTMLButtonElement) pingBtn.disabled = false;
    }
  }

  function stopAutoRefresh(): void {
    autoRefreshEnabled = false;
    pendingUpdateOnVisibilityReturn = false;
    if (autoRefreshTimer !== null) {
      clearInterval(autoRefreshTimer);
      autoRefreshTimer = null;
    }
    const autoBtn = document.getElementById("auto-refresh-toggle");
    if (autoBtn instanceof HTMLButtonElement) {
      autoBtn.setAttribute("aria-pressed", "false");
      autoBtn.textContent = "Auto: Off";
      autoBtn.classList.remove("btn--primary");
      autoBtn.classList.add("btn--ghost");
    }
  }

  function toggleAutoRefresh(): void {
    if (autoRefreshEnabled) {
      stopAutoRefresh();
      showToast("Auto-refresh paused.");
      return;
    }
    if (session === null || session.mode === "dev_preview") return;
    autoRefreshEnabled = true;
    const intervalMs = options?.autoRefreshIntervalMs ?? AUTO_REFRESH_INTERVAL_MS;
    const autoBtn = document.getElementById("auto-refresh-toggle");
    if (autoBtn instanceof HTMLButtonElement) {
      autoBtn.setAttribute("aria-pressed", "true");
      autoBtn.textContent = "Auto: 30s";
      autoBtn.classList.remove("btn--ghost");
      autoBtn.classList.add("btn--primary");
    }
    autoRefreshTimer = setInterval(() => {
      if (document.hidden) {
        pendingUpdateOnVisibilityReturn = true;
        return;
      }
      void refreshLiveDashboard(false);
    }, intervalMs);
    showToast("Auto-refresh enabled (30s, pauses while tab is hidden).");
  }

  const onVisibilityChange = (): void => {
    if (!document.hidden && autoRefreshEnabled && pendingUpdateOnVisibilityReturn) {
      pendingUpdateOnVisibilityReturn = false;
      void refreshLiveDashboard(false);
    }
  };
  document.addEventListener("visibilitychange", onVisibilityChange);

  async function handleSignOut(reasonMessage?: string): Promise<void> {
    await apiClient.logout();
    state = createEmptyLiveAdminState();
    setApiBanner(null);
    renderAll();
    if (reasonMessage !== undefined && reasonMessage !== "") {
      setAuthError(reasonMessage);
      showToast(reasonMessage);
    } else {
      showToast("Operator session signed out and cleared.");
    }
  }

  function initTheme(): void {
    const root = document.documentElement;
    const toggle = document.getElementById("theme-toggle");
    const saved = localStore?.getItem(THEME_KEY) ?? null;
    const initial = saved === "dark" ? "dark" : "light";
    root.setAttribute("data-theme", initial);
    if (toggle !== null) {
      toggle.setAttribute("aria-pressed", String(initial === "dark"));
      toggle.addEventListener("click", () => {
        const next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
        root.setAttribute("data-theme", next);
        toggle.setAttribute("aria-pressed", String(next === "dark"));
        localStore?.setItem(THEME_KEY, next);
      });
    }
  }

  function startOtpCooldown(seconds: number): void {
    const btn = document.getElementById("auth-send-code-btn");
    if (!(btn instanceof HTMLButtonElement)) return;
    if (otpCooldownTimer !== null) clearInterval(otpCooldownTimer);
    let remaining = seconds;
    btn.disabled = true;
    btn.textContent = `Wait ${String(remaining)}s`;
    otpCooldownTimer = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        if (otpCooldownTimer !== null) clearInterval(otpCooldownTimer);
        otpCooldownTimer = null;
        btn.disabled = false;
        btn.textContent = "Send Code";
      } else {
        btn.textContent = `Wait ${String(remaining)}s`;
      }
    }, 1000);
  }

  function initAuthEvents(): void {
    const tabOtp = document.getElementById("auth-tab-otp");
    const tabToken = document.getElementById("auth-tab-token");
    const formOtp = document.getElementById("auth-form-otp");
    const formToken = document.getElementById("auth-form-token");

    const switchAuthTab = (mode: "otp" | "token"): void => {
      setAuthError(null);
      const isOtp = mode === "otp";
      if (tabOtp !== null) {
        tabOtp.classList.toggle("is-active", isOtp);
        tabOtp.setAttribute("aria-selected", String(isOtp));
      }
      if (tabToken !== null) {
        tabToken.classList.toggle("is-active", !isOtp);
        tabToken.setAttribute("aria-selected", String(!isOtp));
      }
      if (formOtp !== null) formOtp.hidden = !isOtp;
      if (formToken !== null) formToken.hidden = isOtp;
    };

    tabOtp?.addEventListener("click", () => {
      switchAuthTab("otp");
    });
    tabToken?.addEventListener("click", () => {
      switchAuthTab("token");
    });

    const sendCodeBtn = document.getElementById("auth-send-code-btn");
    sendCodeBtn?.addEventListener("click", () => {
      void (async (): Promise<void> => {
        setAuthError(null);
        const phoneInput = document.getElementById("auth-phone");
        const phone = phoneInput instanceof HTMLInputElement ? phoneInput.value.trim() : "";
        if (phone === "") {
          setAuthError("Enter your registered operator mobile number first.");
          return;
        }
        if (sendCodeBtn instanceof HTMLButtonElement) sendCodeBtn.disabled = true;
        try {
          const res = await apiClient.requestOtpCode(phone);
          startOtpCooldown(res.resendAfterSeconds);
          showToast("Verification code sent.");
        } catch (error: unknown) {
          if (sendCodeBtn instanceof HTMLButtonElement) sendCodeBtn.disabled = false;
          if (error instanceof AdminApiError) {
            if (error.retryAfterSeconds !== null) {
              startOtpCooldown(error.retryAfterSeconds);
            }
            setAuthError(error.message);
          } else {
            setAuthError("Unable to send verification code.");
          }
        }
      })();
    });

    formOtp?.addEventListener("submit", (event) => {
      event.preventDefault();
      void (async (): Promise<void> => {
        setAuthError(null);
        const phoneInput = document.getElementById("auth-phone");
        const codeInput = document.getElementById("auth-code");
        const submitBtn = document.getElementById("auth-otp-submit-btn");
        const phone = phoneInput instanceof HTMLInputElement ? phoneInput.value.trim() : "";
        const code = codeInput instanceof HTMLInputElement ? codeInput.value.trim() : "";
        if (phone === "" || code === "") {
          setAuthError("Enter both phone number and SMS verification code.");
          return;
        }
        if (submitBtn instanceof HTMLButtonElement) submitBtn.disabled = true;
        try {
          state = createEmptyLiveAdminState();
          await apiClient.signInWithOtp(phone, code);
          if (codeInput instanceof HTMLInputElement) codeInput.value = "";
          renderAll();
          showToast("Staff RBAC verified. Loading live operations console…");
          if (options?.autoProbeOnUnlock !== false) {
            await refreshLiveDashboard(false);
          }
        } catch (error: unknown) {
          setAuthError(error instanceof AdminApiError ? error.message : "OTP verification failed.");
        } finally {
          if (submitBtn instanceof HTMLButtonElement) submitBtn.disabled = false;
        }
      })();
    });

    formToken?.addEventListener("submit", (event) => {
      event.preventDefault();
      void (async (): Promise<void> => {
        setAuthError(null);
        const tokenInput = document.getElementById("auth-bearer-token");
        const submitBtn = document.getElementById("auth-token-submit-btn");
        const rawToken = tokenInput instanceof HTMLInputElement ? tokenInput.value.trim() : "";
        if (submitBtn instanceof HTMLButtonElement) submitBtn.disabled = true;
        try {
          state = createEmptyLiveAdminState();
          await apiClient.verifyBearerToken(rawToken);
          if (tokenInput instanceof HTMLInputElement) tokenInput.value = "";
          renderAll();
          showToast("Operator token verified via /v1/admin/me.");
          if (options?.autoProbeOnUnlock !== false) {
            await refreshLiveDashboard(false);
          }
        } catch (error: unknown) {
          setAuthError(
            error instanceof AdminApiError ? error.message : "Bearer token verification failed.",
          );
        } finally {
          if (submitBtn instanceof HTMLButtonElement) submitBtn.disabled = false;
        }
      })();
    });

    const devBtn = document.getElementById("auth-dev-preview-btn");
    devBtn?.addEventListener("click", () => {
      if (!config.isLoopbackHost) {
        setAuthError("Offline dev preview is strictly disabled outside local loopback hosts.");
        return;
      }
      const nowMs = Date.now();
      state = createInitialAdminState();
      updateSession({
        operatorId: "local-dev",
        mode: "dev_preview",
        accessToken: null,
        accessExpiresAtMs: nowMs + 60 * 60 * 1000,
        refreshToken: null,
        refreshExpiresAtMs: 0,
        authenticatedAtMs: nowMs,
      });
      renderReadinessStatus(false, "Offline Dev Preview (loopback only)", null);
      renderAll();
      showToast("Unlocked local loopback dev preview.");
    });

    document.getElementById("sign-out-btn")?.addEventListener("click", () => {
      void handleSignOut();
    });
  }

  async function executeConfirmedCommand(
    command: SensitiveOpsCommand,
    reason: string,
    typedToken: string,
    acknowledgedRunbook: boolean,
  ): Promise<
    { readonly ok: true; readonly toast: string } | { readonly ok: false; readonly error: string }
  > {
    if (session === null) {
      return { ok: false, error: "Operator session expired." };
    }
    const spec = describeConfirmation(state, command);
    if (spec === null) {
      return { ok: false, error: "Target record no longer exists." };
    }
    const gate = validateConfirmationGates(spec, {
      reason,
      typedToken,
      acknowledgedRunbook,
    });
    if (!gate.ok) return gate;
    const trimmedReason = gate.trimmedReason;
    const nowIso = new Date().toISOString();

    // Live RBAC backend mutations for Safety Reports and Date Force-Majeure Refunds
    if (session.mode !== "dev_preview") {
      if (command.kind === "safety_decision") {
        try {
          const res = await apiClient.resolveReport(command.ticketId, {
            decision: command.decision,
            reason: trimmedReason,
          });
          mutationEpoch += 1;
          state = {
            ...appendAuditEntry(state, {
              timestampIso: nowIso,
              operatorId: res.operator_id,
              action: `safety.${command.decision}`,
              targetId: command.ticketId,
              summary: `status:${res.report.status} (${res.report.review_stage})`,
              reason: trimmedReason,
              ...(res.trace_id !== undefined ? { traceId: res.trace_id } : {}),
            }),
            safety: state.safety.map((s) =>
              s.id === command.ticketId
                ? {
                    ...s,
                    status: res.report.status,
                    reviewStage: res.report.review_stage,
                    accountSuspended: res.report.effect.account_suspended,
                    matchHoldActive: res.report.effect.match_hold_active,
                    lastDecisionNote: res.report.decision,
                  }
                : s,
            ),
          };
          await refreshLiveDashboard(false);
          return {
            ok: true,
            toast: `Report ${command.ticketId} updated (${res.report.status}).`,
          };
        } catch (error: unknown) {
          return {
            ok: false,
            error:
              error instanceof AdminApiError
                ? error.message
                : "Failed to resolve safety report via API.",
          };
        }
      }

      if (command.kind === "date_action") {
        try {
          const targetDateCurrency =
            state.dates.find((d) => d.id === command.dateId)?.currency ?? "USD";
          const res = await apiClient.triggerForceMajeure(command.dateId, {
            reason: trimmedReason,
          });
          mutationEpoch += 1;
          state = {
            ...appendAuditEntry(state, {
              timestampIso: nowIso,
              operatorId: res.operator_id,
              action: "date.force_majeure",
              targetId: command.dateId,
              summary: `${res.date_state} · refunded ${String(res.refunded_orders)} order(s) (${formatMinorCurrency(res.total_refund_minor, targetDateCurrency)} / ${String(res.percentage)}%)`,
              reason: trimmedReason,
              ...(res.trace_id !== undefined ? { traceId: res.trace_id } : {}),
            }),
            dates: state.dates.map((d) =>
              d.id === command.dateId ? { ...d, status: res.date_state } : d,
            ),
          };
          await refreshLiveDashboard(false);
          return {
            ok: true,
            toast: `Force-majeure 100% refund executed for ${command.dateId}.`,
          };
        } catch (error: unknown) {
          return {
            ok: false,
            error:
              error instanceof AdminApiError
                ? error.message
                : "Failed to trigger force-majeure refund via API.",
          };
        }
      }
    }

    // Local staged feature switches or loopback offline demo transitions
    const localOutcome = applyOpsCommand(state, {
      command,
      reason: trimmedReason,
      typedToken,
      acknowledgedRunbook,
      operatorId: session.operatorId,
      nowIso,
    });
    if (!localOutcome.ok) return localOutcome;
    state = localOutcome.state;
    return { ok: true, toast: localOutcome.toast };
  }

  function initShellEvents(): void {
    const regionEl = document.getElementById("region-label");
    if (regionEl !== null) regionEl.textContent = config.regionLabel;

    const apiInput = document.getElementById("api-url-input");
    if (apiInput instanceof HTMLInputElement) {
      apiInput.value = activeApiBaseUrl;
    }

    const navButtons = Array.from(document.querySelectorAll<HTMLButtonElement>(".nav-item"));
    navButtons.forEach((btn, idx) => {
      btn.addEventListener("click", () => {
        const target = btn.getAttribute("data-view");
        if (isAdminView(target)) switchView(target);
      });
      btn.addEventListener("keydown", (event) => {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        event.preventDefault();
        const delta = event.key === "ArrowDown" ? 1 : -1;
        const nextIdx = (idx + delta + navButtons.length) % navButtons.length;
        const nextBtn = navButtons[nextIdx];
        if (nextBtn !== undefined) {
          nextBtn.focus();
          const target = nextBtn.getAttribute("data-view");
          if (isAdminView(target)) switchView(target);
        }
      });
    });

    const search = document.getElementById("global-search");
    if (search instanceof HTMLInputElement) {
      search.addEventListener("input", () => {
        state = { ...state, search: search.value.trim() };
        renderDates();
        renderVenues();
        renderSafety();
        renderUsers();
      });
    }

    document.getElementById("refresh-live-btn")?.addEventListener("click", () => {
      void refreshLiveDashboard(true);
    });
    document.getElementById("auto-refresh-toggle")?.addEventListener("click", () => {
      toggleAutoRefresh();
    });

    document.querySelectorAll<HTMLButtonElement>("#date-filters .pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        const rawStatus = pill.getAttribute("data-status");
        const nextFilter: DateFilter = isDateFilter(rawStatus) ? rawStatus : "ALL";
        state = { ...state, dateFilter: nextFilter };
        document.querySelectorAll<HTMLButtonElement>("#date-filters .pill").forEach((p) => {
          p.classList.toggle("is-active", p === pill);
        });
        renderDates();
        announceForScreenReader(`Filtered dates by ${nextFilter}`);
      });
    });

    // Add Venue Modal (loopback dev preview)
    const venueModal = document.getElementById("venue-modal");
    const openVenueBtn = document.getElementById("open-venue-modal");
    const venueError = document.getElementById("venue-form-error");
    const closeVenueModal = (): void => {
      if (venueModal !== null) venueModal.hidden = true;
      if (venueError !== null) {
        venueError.textContent = "";
        venueError.hidden = true;
      }
      if (lastFocusBeforeModal !== null) {
        lastFocusBeforeModal.focus();
        lastFocusBeforeModal = null;
      }
    };

    openVenueBtn?.addEventListener("click", () => {
      lastFocusBeforeModal = openVenueBtn;
      if (venueModal !== null) {
        venueModal.hidden = false;
        const nameInput = document.getElementById("venue-name");
        if (nameInput instanceof HTMLInputElement) nameInput.focus();
      }
    });
    document.getElementById("close-venue-modal")?.addEventListener("click", closeVenueModal);
    document.getElementById("cancel-venue-modal")?.addEventListener("click", closeVenueModal);

    const venueForm = document.getElementById("venue-form");
    if (venueForm instanceof HTMLFormElement) {
      venueForm.addEventListener("submit", (event) => {
        event.preventDefault();
        if (session === null) return;
        const nameEl = document.getElementById("venue-name");
        const hoodEl = document.getElementById("venue-hood");
        const catEl = document.getElementById("venue-category");
        const curEl = document.getElementById("venue-currency");
        const priceEl = document.getElementById("venue-price");
        const pkgEl = document.getElementById("venue-pkg");
        const dietEl = document.getElementById("venue-diet");

        const outcome = addPartnerVenue(state, {
          name: nameEl instanceof HTMLInputElement ? nameEl.value : "",
          hood: hoodEl instanceof HTMLInputElement ? hoodEl.value : "",
          ...(catEl instanceof HTMLSelectElement
            ? { category: catEl.value as SafeVenueCategory }
            : {}),
          ...(curEl instanceof HTMLSelectElement ? { currency: curEl.value } : {}),
          priceUsd: priceEl instanceof HTMLInputElement ? Number(priceEl.value) : Number.NaN,
          packageName: pkgEl instanceof HTMLInputElement ? pkgEl.value : "",
          dietaryRaw: dietEl instanceof HTMLInputElement ? dietEl.value : "",
          operatorId: session.operatorId,
          nowIso: new Date().toISOString(),
        });

        if (!outcome.ok) {
          if (venueError !== null) {
            venueError.textContent = outcome.error;
            venueError.hidden = false;
          }
          return;
        }

        state = outcome.state;
        venueForm.reset();
        closeVenueModal();
        switchView("venues");
        renderAll();
        showToast(outcome.toast);
      });
    }

    // Double-Action Confirmation Modal
    document.getElementById("close-confirm-modal")?.addEventListener("click", closeConfirmModal);
    document.getElementById("cancel-confirm-modal")?.addEventListener("click", closeConfirmModal);

    const confirmForm = document.getElementById("confirm-form");
    if (confirmForm instanceof HTMLFormElement) {
      confirmForm.addEventListener("submit", (event) => {
        event.preventDefault();
        if (confirmInFlight || pendingCommand === null || session === null) return;

        const commandToRun = pendingCommand;
        const reasonEl = document.getElementById("confirm-reason");
        const tokenEl = document.getElementById("confirm-token-input");
        const checkEl = document.getElementById("confirm-runbook-check");
        const errBox = document.getElementById("confirm-error");
        const submitBtn = document.getElementById("submit-confirm-modal");

        confirmInFlight = true;
        if (submitBtn instanceof HTMLButtonElement) submitBtn.disabled = true;

        void (async (): Promise<void> => {
          try {
            const outcome = await executeConfirmedCommand(
              commandToRun,
              reasonEl instanceof HTMLTextAreaElement ? reasonEl.value : "",
              tokenEl instanceof HTMLInputElement ? tokenEl.value : "",
              checkEl instanceof HTMLInputElement ? checkEl.checked : false,
            );

            if (!outcome.ok) {
              if (errBox !== null) {
                errBox.textContent = outcome.error;
                errBox.hidden = false;
              }
              return;
            }

            closeConfirmModal();
            renderAll();
            showToast(outcome.toast);
          } finally {
            confirmInFlight = false;
            if (submitBtn instanceof HTMLButtonElement) submitBtn.disabled = false;
          }
        })();
      });
    }

    // Global Keyboard Shortcuts (`/`, `r`, `Escape`)
    const onGlobalKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        if (pendingCommand !== null) {
          closeConfirmModal();
          return;
        }
        if (venueModal !== null && !venueModal.hidden) {
          closeVenueModal();
          return;
        }
        if (
          search instanceof HTMLInputElement &&
          (document.activeElement === search || state.search !== "")
        ) {
          resetSearchAndDateFilter();
          search.blur();
        }
        return;
      }

      if (session === null) return;
      const modalOpen = pendingCommand !== null || (venueModal !== null && !venueModal.hidden);
      if (modalOpen || isEditableTarget(event.target)) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;

      if (event.key === "/") {
        event.preventDefault();
        if (search instanceof HTMLInputElement) {
          search.focus();
          search.select();
          announceForScreenReader("Focused global search.");
        }
        return;
      }

      if (event.key === "r" || event.key === "R") {
        if (session.mode !== "dev_preview") {
          event.preventDefault();
          void refreshLiveDashboard(true);
        }
      }
    };
    document.addEventListener("keydown", onGlobalKeyDown);
    cleanupKeydown = () => {
      document.removeEventListener("keydown", onGlobalKeyDown);
    };

    // API Readiness Probe & Banner controls
    document.getElementById("ping-api-btn")?.addEventListener("click", () => {
      void probeApiReadiness(true);
    });
    document.getElementById("api-banner-retry")?.addEventListener("click", () => {
      if (session !== null && session.mode !== "dev_preview") {
        void refreshLiveDashboard(true);
      } else {
        void probeApiReadiness(true);
      }
    });
    document.getElementById("api-banner-dismiss")?.addEventListener("click", () => {
      setApiBanner(null);
    });

    // Audit JSON & CSV Export
    document.getElementById("export-audit-btn")?.addEventListener("click", () => {
      if (state.auditLog.length === 0) {
        showToast("No shift audit entries to export yet.");
        return;
      }
      const stamp = new Date().toISOString().slice(0, 10);
      downloadBlob(
        `serendip-ops-audit-${stamp}.json`,
        "application/json",
        JSON.stringify(state.auditLog, null, 2),
      );
      showToast(`Exported ${String(state.auditLog.length)} audit record(s) as JSON.`);
    });

    document.getElementById("export-audit-csv-btn")?.addEventListener("click", () => {
      if (state.auditLog.length === 0) {
        showToast("No shift audit entries to export yet.");
        return;
      }
      const stamp = new Date().toISOString().slice(0, 10);
      downloadBlob(
        `serendip-ops-audit-${stamp}.csv`,
        "text/csv;charset=utf-8",
        formatAuditLogCsv(state.auditLog),
      );
      showToast(`Exported ${String(state.auditLog.length)} audit record(s) as CSV.`);
    });
  }

  initTheme();
  renderExternalLinks();
  initAuthEvents();
  initShellEvents();
  syncAuthGate();
  renderAll();

  if (session !== null && session.mode !== "dev_preview" && options?.autoProbeOnUnlock !== false) {
    void refreshLiveDashboard(false);
  }

  return {
    getState: () => state,
    getSession: () => session,
    getConfig: () => config,
    refreshLive: () => refreshLiveDashboard(true),
    destroy(): void {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (cleanupKeydown !== null) cleanupKeydown();
      stopAutoRefresh();
      if (idleWatch !== null) idleWatch.dispose();
      if (toastTimer !== null) clearTimeout(toastTimer);
      if (otpCooldownTimer !== null) clearInterval(otpCooldownTimer);
    },
  };
}

if (
  typeof window !== "undefined" &&
  window.__SERENDIP_ADMIN_NO_AUTOBOOT__ !== true &&
  document.getElementById("auth-gate") !== null
) {
  initAdminConsole();
}
