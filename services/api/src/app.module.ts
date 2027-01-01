import { Module } from "@nestjs/common";
import type { DynamicModule } from "@nestjs/common";
import type { InterviewProvider } from "@serendipity/ai-adapters";
import type { AuthService } from "@serendipity/auth";
import type { Environment } from "@serendipity/config";
import type {
  AccountRepository,
  AdminRepository,
  AgentMemoryRepository,
  AgentOnboardingCodeRepository,
  CheckinRepository,
  ConsentAdminRepository,
  FeedbackRepository,
  HomeRepository,
  InterviewRepository,
  InvitationRepository,
  PaymentRepository,
  ProfileRepository,
  PushNotifier,
  RelationshipRepository,
  RevealRepository,
  SafetyRepository,
} from "@serendipity/db";
import { inMemoryAgentMemoryRepository } from "@serendipity/db/memory";
import { createNoopPushNotifier } from "@serendipity/db/push";
import { noopProductTelemetryRepository } from "@serendipity/db/telemetry";
import type { ProductTelemetryRepository } from "@serendipity/db/telemetry";
import { inMemoryWaitlistRepository } from "@serendipity/db/waitlist";
import type { WaitlistRepository } from "@serendipity/db/waitlist";
import type { FakeIdentityProvider, IdentityService } from "@serendipity/identity";
import type { PaymentProvider, SandboxPaymentProvider } from "@serendipity/payments";
import type { PrivacyService } from "@serendipity/privacy";

import { AccountController } from "./account.controller.js";
import { AdminController } from "./admin.controller.js";
import { AgentOnboardingService } from "./agent-onboarding.js";
import { AgentController } from "./agent.controller.js";
import { AuthController } from "./auth.controller.js";
import { adminCallers, sessionCallers } from "./callers.js";
import type { Callers } from "./callers.js";
import { CardsController } from "./cards.controller.js";
import { CheckinController } from "./checkin.controller.js";
import { ApiError } from "./errors.js";
import { FeedbackController } from "./feedback.controller.js";
import { HealthController } from "./health.controller.js";
import { HomeController } from "./home.controller.js";
import { IdentityController } from "./identity.controller.js";
import { InvitationsController } from "./invitations.controller.js";
import type { Lifecycle } from "./lifecycle.js";
import type { Logger } from "./logging.js";
import type { Metrics } from "./metrics.js";
import { PaymentsController } from "./payments.controller.js";
import { PrivacyController } from "./privacy.controller.js";
import { ProfileController } from "./profile.controller.js";
import type { Readiness } from "./readiness.js";
import { RelationshipsController } from "./relationships.controller.js";
import { SafetyController } from "./safety.controller.js";
import { WaitlistController } from "./waitlist.controller.js";
import {
  ACCOUNT,
  ADMIN_CALLERS,
  ADMIN_REPO,
  AGENT_MEMORY,
  AGENT_ONBOARDING,
  APP_ENV,
  AUTH,
  CALLERS,
  CHECKINS,
  CHECKIN_SECRET,
  CLOCK,
  CONSENT_ADMIN,
  FEEDBACK,
  HOME,
  IDENTITY_SANDBOX,
  IDENTITY_SERVICE,
  INTERVIEW_PROVIDER,
  INTERVIEW_REPO,
  INVITATIONS,
  LIFECYCLE,
  LOGGER,
  METRICS,
  PAID_BOOKING_ENABLED,
  PAYMENTS_REPO,
  PAYMENT_PROVIDER,
  PAYMENT_SANDBOX,
  PRIVACY_SERVICE,
  PROFILE,
  PUSH_NOTIFIER,
  READINESS,
  RELATIONSHIPS,
  REVEAL,
  SAFETY,
  TELEMETRY,
  WAITLIST_REPO,
} from "./tokens.js";

/** The signed-in person's endpoints and what they need: invitations (ser-p04-02), pause and resume (ser-p05-04). */
export interface InvitationsDeps {
  readonly repository: InvitationRepository;
  /** Left out, the pause and resume endpoints are not served. */
  readonly account?: AccountRepository;
  /** Left out, the feedback endpoints are not served (ser-p05-01). */
  readonly feedback?: FeedbackRepository;
  /** Left out, the chat endpoints are not served (ser-p05-02). */
  readonly relationships?: RelationshipRepository;
  /** Left out, the card endpoints are not served (ADR-0021). */
  readonly reveal?: RevealRepository;
  /** Left out, the report endpoints are not served (ADR-0022). */
  readonly safety?: SafetyRepository;
  readonly callers: Callers;
  readonly clock?: () => Date;
}

export interface CommercialDeps {
  readonly env: Environment;
  readonly callers: Callers;
  readonly clock?: () => Date;
  readonly home?: HomeRepository;
  readonly profile?: {
    readonly repository: ProfileRepository;
    readonly interviews: InterviewRepository;
    readonly ai: InterviewProvider;
    readonly consents: ConsentAdminRepository;
    readonly memory?: AgentMemoryRepository | undefined;
    readonly codes?: AgentOnboardingCodeRepository | undefined;
    readonly reviewDemoClaimCode?: string | null | undefined;
  };
  readonly identity?: {
    readonly service: IdentityService;
    readonly sandbox: FakeIdentityProvider | null;
  };
  readonly privacy?: {
    readonly service: PrivacyService;
    readonly consents: ConsentAdminRepository;
  };
  readonly payments?: {
    readonly repository: PaymentRepository;
    readonly provider: PaymentProvider;
    readonly sandbox: SandboxPaymentProvider | null;
    readonly paidBookingEnabled: boolean;
  };
  readonly checkins?: {
    readonly repository: CheckinRepository;
    readonly secret: string;
  };
}

export interface AdminDeps {
  readonly repository: AdminRepository;
  readonly callers?: Callers | undefined;
  readonly adminUserIds?: readonly string[] | undefined;
  readonly operatorTokens?: readonly string[] | undefined;
  readonly paymentProvider?: PaymentProvider | undefined;
  readonly clock?: (() => Date) | undefined;
}

export interface AppModuleDeps {
  readonly env?: Environment | undefined;
  readonly readiness: Readiness;
  readonly metrics: Metrics;
  readonly lifecycle: Lifecycle;
  readonly logger: Logger;
  /** Left out, the invitation endpoints are not served (the probes-only tests). */
  readonly invitations?: InvitationsDeps;
  /**
   * Sign-in (ser-p01-10). Left out, the endpoints are not served; `null`, they
   * answer 503 (a deployed environment with no SMS provider yet).
   */
  readonly auth?: AuthService | null;
  readonly commercial?: CommercialDeps;
  readonly admin?: AdminDeps;
  readonly push?: PushNotifier;
  readonly telemetry?: ProductTelemetryRepository | undefined;
  readonly waitlist?: WaitlistRepository | undefined;
}

function fallbackPaymentProvider(): PaymentProvider {
  return {
    name: "unconfigured",
    createOrder: () =>
      Promise.reject(new ApiError("unavailable", "Payment provider is not configured.")),
    queryOrder: () =>
      Promise.reject(new ApiError("unavailable", "Payment provider is not configured.")),
    requestRefund: () =>
      Promise.reject(new ApiError("unavailable", "Payment provider is not configured.")),
    parseWebhook: () => {
      throw new ApiError("unavailable", "Payment provider is not configured.");
    },
  };
}

/**
 * The root of the modular monolith (ARCH-001 §4).
 */
@Module({})
export class AppModule {
  static with(deps: AppModuleDeps): DynamicModule {
    const commercial = deps.commercial;
    const admin = deps.admin;
    const effectiveEnv: Environment = deps.env ?? commercial?.env ?? "test";
    const callersValue =
      deps.invitations?.callers ??
      commercial?.callers ??
      admin?.callers ??
      (admin !== undefined ? sessionCallers(effectiveEnv, deps.auth ?? null) : undefined);
    const clockValue =
      deps.invitations?.clock ?? commercial?.clock ?? admin?.clock ?? (() => new Date());
    const consentsValue = commercial?.profile?.consents ?? commercial?.privacy?.consents;
    const telemetryValue = deps.telemetry ?? noopProductTelemetryRepository();
    const waitlistValue = deps.waitlist ?? inMemoryWaitlistRepository();
    const pushValue =
      deps.push ??
      createNoopPushNotifier({
        onOutcome: (kind, outcome, count) => {
          deps.metrics.observePushNotification(kind, outcome, count);
        },
      });
    const sharedPaymentProvider =
      commercial?.payments?.provider ?? admin?.paymentProvider ?? fallbackPaymentProvider();
    const memoryValue =
      commercial?.profile !== undefined
        ? (commercial.profile.memory ?? inMemoryAgentMemoryRepository())
        : undefined;
    const agentOnboardingValue =
      commercial?.profile !== undefined && memoryValue !== undefined
        ? new AgentOnboardingService({
            env: effectiveEnv,
            auth: deps.auth ?? null,
            profiles: commercial.profile.repository,
            consents: commercial.profile.consents,
            memory: memoryValue,
            codes: commercial.profile.codes,
            reviewDemoClaimCode: commercial.profile.reviewDemoClaimCode ?? null,
            home: commercial.home,
            devIdentity: commercial.identity,
            clock: clockValue,
          })
        : undefined;

    return {
      module: AppModule,
      controllers: [
        HealthController,
        WaitlistController,
        ...(deps.invitations === undefined ? [] : [InvitationsController]),
        ...(deps.invitations?.account === undefined ? [] : [AccountController]),
        ...(deps.invitations?.feedback === undefined ? [] : [FeedbackController]),
        ...(deps.invitations?.relationships === undefined ? [] : [RelationshipsController]),
        ...(deps.invitations?.reveal === undefined ? [] : [CardsController]),
        ...(deps.invitations?.safety === undefined ? [] : [SafetyController]),
        ...(deps.auth === undefined ? [] : [AuthController]),
        ...(commercial?.home === undefined ? [] : [HomeController]),
        ...(commercial?.profile === undefined ? [] : [ProfileController, AgentController]),
        ...(commercial?.identity === undefined ? [] : [IdentityController]),
        ...(commercial?.privacy === undefined ? [] : [PrivacyController]),
        ...(commercial?.payments === undefined ? [] : [PaymentsController]),
        ...(commercial?.checkins === undefined ? [] : [CheckinController]),
        ...(admin === undefined ? [] : [AdminController]),
      ],
      providers: [
        { provide: READINESS, useValue: deps.readiness },
        { provide: METRICS, useValue: deps.metrics },
        { provide: LIFECYCLE, useValue: deps.lifecycle },
        { provide: LOGGER, useValue: deps.logger },
        { provide: PUSH_NOTIFIER, useValue: pushValue },
        { provide: TELEMETRY, useValue: telemetryValue },
        { provide: WAITLIST_REPO, useValue: waitlistValue },
        { provide: CLOCK, useValue: clockValue },
        ...(deps.auth === undefined ? [] : [{ provide: AUTH, useValue: deps.auth }]),
        ...(callersValue === undefined ? [] : [{ provide: CALLERS, useValue: callersValue }]),
        ...(commercial?.payments !== undefined || admin !== undefined
          ? [{ provide: PAYMENT_PROVIDER, useValue: sharedPaymentProvider }]
          : []),
        ...(admin === undefined
          ? []
          : [
              { provide: ADMIN_REPO, useValue: admin.repository },
              {
                provide: ADMIN_CALLERS,
                useValue: adminCallers({
                  callers: admin.callers ?? callersValue ?? sessionCallers(effectiveEnv, null),
                  adminUserIds: admin.adminUserIds,
                  operatorTokens: admin.operatorTokens,
                }),
              },
            ]),
        ...(deps.invitations === undefined
          ? []
          : [
              { provide: INVITATIONS, useValue: deps.invitations.repository },
              ...(deps.invitations.account === undefined
                ? []
                : [{ provide: ACCOUNT, useValue: deps.invitations.account }]),
              ...(deps.invitations.feedback === undefined
                ? []
                : [{ provide: FEEDBACK, useValue: deps.invitations.feedback }]),
              ...(deps.invitations.relationships === undefined
                ? []
                : [{ provide: RELATIONSHIPS, useValue: deps.invitations.relationships }]),
              ...(deps.invitations.reveal === undefined
                ? []
                : [{ provide: REVEAL, useValue: deps.invitations.reveal }]),
              ...(deps.invitations.safety === undefined
                ? []
                : [{ provide: SAFETY, useValue: deps.invitations.safety }]),
            ]),
        ...(commercial === undefined
          ? []
          : [
              { provide: APP_ENV, useValue: commercial.env },
              ...(commercial.home === undefined
                ? []
                : [{ provide: HOME, useValue: commercial.home }]),
              ...(consentsValue === undefined
                ? []
                : [{ provide: CONSENT_ADMIN, useValue: consentsValue }]),
              ...(commercial.profile === undefined
                ? []
                : [
                    { provide: PROFILE, useValue: commercial.profile.repository },
                    { provide: INTERVIEW_REPO, useValue: commercial.profile.interviews },
                    { provide: INTERVIEW_PROVIDER, useValue: commercial.profile.ai },
                    {
                      provide: AGENT_MEMORY,
                      useValue: memoryValue ?? inMemoryAgentMemoryRepository(),
                    },
                    ...(agentOnboardingValue === undefined
                      ? []
                      : [{ provide: AGENT_ONBOARDING, useValue: agentOnboardingValue }]),
                  ]),
              ...(commercial.identity === undefined
                ? []
                : [
                    { provide: IDENTITY_SERVICE, useValue: commercial.identity.service },
                    { provide: IDENTITY_SANDBOX, useValue: commercial.identity.sandbox },
                  ]),
              ...(commercial.privacy === undefined
                ? []
                : [{ provide: PRIVACY_SERVICE, useValue: commercial.privacy.service }]),
              ...(commercial.payments === undefined
                ? []
                : [
                    { provide: PAYMENTS_REPO, useValue: commercial.payments.repository },
                    { provide: PAYMENT_SANDBOX, useValue: commercial.payments.sandbox },
                    {
                      provide: PAID_BOOKING_ENABLED,
                      useValue: commercial.payments.paidBookingEnabled,
                    },
                  ]),
              ...(commercial.checkins === undefined
                ? []
                : [
                    { provide: CHECKINS, useValue: commercial.checkins.repository },
                    { provide: CHECKIN_SECRET, useValue: commercial.checkins.secret },
                  ]),
            ]),
      ],
    };
  }
}
