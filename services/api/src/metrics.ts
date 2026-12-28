import type { Environment } from "@serendipity/config";
import { PUSH_KINDS, PUSH_OUTCOMES } from "@serendipity/db/push";
import type { PushNotificationKind, PushOutcome } from "@serendipity/db/push";
import { PRODUCT_EVENT_NAMES } from "@serendipity/db/telemetry";
import type { ProductEventName } from "@serendipity/db/telemetry";
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from "prom-client";

/**
 * The route label of a request that matched no route. Never the raw path: a
 * client can send any path, which would grow the metric without bound and
 * could carry personal data.
 */
export const UNMATCHED_ROUTE = "unmatched";

const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);

export const AUTH_METRIC_EVENTS = [
  "code_requested",
  "code_rate_limited",
  "signin_succeeded",
  "signin_failed",
  "refresh_succeeded",
  "refresh_rejected",
] as const;
export type AuthMetricEvent = (typeof AUTH_METRIC_EVENTS)[number];

export const INVITATION_METRIC_EVENTS = ["accepted", "declined"] as const;
export type InvitationMetricEvent = (typeof INVITATION_METRIC_EVENTS)[number];

export const PAYMENT_WEBHOOK_OUTCOMES = ["processed", "duplicate", "mismatch", "rejected"] as const;
export type PaymentWebhookMetricOutcome = (typeof PAYMENT_WEBHOOK_OUTCOMES)[number];

export const SAFETY_METRIC_EVENTS = [
  "report_filed",
  "high_risk_hold",
  "admin_resolved",
  "force_majeure",
] as const;
export type SafetyMetricEvent = (typeof SAFETY_METRIC_EVENTS)[number];

export const ADMIN_METRIC_ACTIONS = [
  "report_resolve",
  "force_majeure",
  "user_status_change",
  "venue_create",
  "venue_status_change",
  "denied",
] as const;
export type AdminMetricAction = (typeof ADMIN_METRIC_ACTIONS)[number];

export const ONBOARDING_METRIC_EVENTS = PRODUCT_EVENT_NAMES;
export type OnboardingMetricEvent = ProductEventName;

export interface ObservedRequest {
  readonly method: string;
  /** The route template, e.g. `/v1/dates/:id`; undefined when no route matched. */
  readonly route: string | undefined;
  readonly status: number;
  readonly seconds: number;
}

export interface Metrics {
  /** The Prometheus text exposition content type. */
  readonly contentType: string;
  render(): Promise<string>;
  observeRequest(request: ObservedRequest): void;
  /** An exception no handler expected: a bug. Its route is in the log line. */
  observeUnhandledError(): void;
  observeAuthEvent(event: AuthMetricEvent): void;
  observeInvitationEvent(event: InvitationMetricEvent): void;
  observePaymentWebhook(outcome: PaymentWebhookMetricOutcome): void;
  observeSafetyEvent(event: SafetyMetricEvent): void;
  observeAdminAction(action: AdminMetricAction): void;
  observeOnboardingEvent(event: OnboardingMetricEvent): void;
  observePushNotification(kind: PushNotificationKind, outcome: PushOutcome, count?: number): void;
}

/**
 * A registry of its own per service instance: Node.js process metrics, HTTP
 * request metrics, domain business counters, and readiness, which `isReady`
 * computes at every scrape so the gauge never depends on someone polling /readyz.
 */
export function createMetrics(env: Environment, isReady: () => Promise<boolean>): Metrics {
  const registry = new Registry();
  collectDefaultMetrics({ register: registry });

  const labelNames = ["method", "route", "status"] as const;
  const requests = new Counter({
    name: "serendipity_http_requests_total",
    help: "HTTP requests by method, route template and status code.",
    labelNames,
    registers: [registry],
  });
  const duration = new Histogram({
    name: "serendipity_http_request_duration_seconds",
    help: "HTTP request duration by method, route template and status code.",
    labelNames,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    registers: [registry],
  });
  new Gauge({
    name: "serendipity_ready",
    help: "1 if the service is ready (the /readyz checks pass), 0 if not; checked at each scrape.",
    registers: [registry],
    async collect() {
      this.set((await isReady().catch(() => false)) ? 1 : 0);
    },
  });
  // No labels, so the series exists at 0 from the start and Prometheus's
  // increase() sees the first error.
  const unhandled = new Counter({
    name: "serendipity_unhandled_errors_total",
    help: "Exceptions no handler expected (bugs); the log line names the route.",
    registers: [registry],
  });
  new Gauge({
    name: "serendipity_api_info",
    help: "Always 1; the labels describe the running service.",
    labelNames: ["env"] as const,
    registers: [registry],
  }).set({ env }, 1);

  const authEvents = new Counter({
    name: "serendipity_auth_events_total",
    help: "Authentication and session lifecycle events by outcome.",
    labelNames: ["event"] as const,
    registers: [registry],
  });
  for (const event of AUTH_METRIC_EVENTS) authEvents.inc({ event }, 0);

  const invitationEvents = new Counter({
    name: "serendipity_invitation_events_total",
    help: "Anonymous date invitation responses by answer.",
    labelNames: ["event"] as const,
    registers: [registry],
  });
  for (const event of INVITATION_METRIC_EVENTS) invitationEvents.inc({ event }, 0);

  const paymentWebhooks = new Counter({
    name: "serendipity_payment_webhook_events_total",
    help: "Payment provider webhook outcomes.",
    labelNames: ["outcome"] as const,
    registers: [registry],
  });
  for (const outcome of PAYMENT_WEBHOOK_OUTCOMES) paymentWebhooks.inc({ outcome }, 0);

  const safetyEvents = new Counter({
    name: "serendipity_safety_events_total",
    help: "Safety reports, automatic high-risk holds, and staff interventions.",
    labelNames: ["event"] as const,
    registers: [registry],
  });
  for (const event of SAFETY_METRIC_EVENTS) safetyEvents.inc({ event }, 0);

  const adminActions = new Counter({
    name: "serendipity_admin_actions_total",
    help: "Staff admin mutations and RBAC denials.",
    labelNames: ["action"] as const,
    registers: [registry],
  });
  for (const action of ADMIN_METRIC_ACTIONS) adminActions.inc({ action }, 0);

  const onboardingEvents = new Counter({
    name: "serendipity_onboarding_events_total",
    help: "First-party product funnel and date lifecycle events by event name.",
    labelNames: ["event"] as const,
    registers: [registry],
  });
  for (const event of ONBOARDING_METRIC_EVENTS) onboardingEvents.inc({ event }, 0);

  const pushNotifications = new Counter({
    name: "serendipity_push_notifications_total",
    help: "Privacy-safe push notification dispatches by lifecycle kind and outcome.",
    labelNames: ["kind", "outcome"] as const,
    registers: [registry],
  });
  for (const kind of PUSH_KINDS) {
    for (const outcome of PUSH_OUTCOMES) {
      pushNotifications.inc({ kind, outcome }, 0);
    }
  }

  return {
    contentType: registry.contentType,
    render: () => registry.metrics(),
    observeRequest({ method, route, status, seconds }) {
      const labels = {
        method: METHODS.has(method) ? method : "OTHER",
        route: route ?? UNMATCHED_ROUTE,
        status: String(status),
      };
      requests.inc(labels);
      duration.observe(labels, seconds);
    },
    observeUnhandledError() {
      unhandled.inc();
    },
    observeAuthEvent(event) {
      authEvents.inc({ event });
    },
    observeInvitationEvent(event) {
      invitationEvents.inc({ event });
    },
    observePaymentWebhook(outcome) {
      paymentWebhooks.inc({ outcome });
    },
    observeSafetyEvent(event) {
      safetyEvents.inc({ event });
    },
    observeAdminAction(action) {
      adminActions.inc({ action });
    },
    observeOnboardingEvent(event) {
      onboardingEvents.inc({ event });
    },
    observePushNotification(kind, outcome, count = 1) {
      if (count > 0) pushNotifications.inc({ kind, outcome }, count);
    },
  };
}
