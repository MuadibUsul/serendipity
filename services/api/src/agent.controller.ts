import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Optional,
  Param,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import type { ProductTelemetryRepository } from "@serendipity/db/telemetry";
import type { FastifyRequest } from "fastify";

import {
  buildAgentSkillMarkdown,
  normalizeAgentName,
  normalizeShortCode,
} from "./agent-onboarding.js";
import type { AgentOnboardingService } from "./agent-onboarding.js";
import { isPlainObject, ownField } from "./body.js";
import type { Callers } from "./callers.js";
import { ApiError } from "./errors.js";
import type { Metrics } from "./metrics.js";
import { AGENT_ONBOARDING, CALLERS, CLOCK, METRICS, TELEMETRY } from "./tokens.js";
import { traceOf } from "./tracing.js";

const SAFE_HOST_RE = /^[A-Za-z0-9.:[\]-]{1,128}$/;

function resolvePublicOrigin(request: FastifyRequest): string {
  const rawProto = request.headers["x-forwarded-proto"];
  const protoHeader = Array.isArray(rawProto) ? rawProto[0] : rawProto;
  const proto =
    typeof protoHeader === "string" && /^https?$/i.test(protoHeader.split(",")[0]?.trim() ?? "")
      ? (protoHeader.split(",")[0]?.trim().toLowerCase() ?? "http")
      : request.protocol === "https"
        ? "https"
        : "http";

  const rawHost = request.headers["x-forwarded-host"] ?? request.headers.host;
  const hostHeader = Array.isArray(rawHost) ? rawHost[0] : rawHost;
  const hostCandidate =
    typeof hostHeader === "string" ? (hostHeader.split(",")[0]?.trim() ?? "") : "";
  const host = SAFE_HOST_RE.test(hostCandidate) ? hostCandidate : "api.meetserendip.com";

  return `${proto}://${host}`;
}

@Controller("v1/agent")
export class AgentController {
  constructor(
    @Inject(AGENT_ONBOARDING) private readonly onboarding: AgentOnboardingService,
    @Inject(CALLERS) private readonly callers: Callers,
    @Optional() @Inject(METRICS) private readonly metrics?: Metrics,
    @Optional() @Inject(TELEMETRY) private readonly telemetry?: ProductTelemetryRepository,
    @Optional() @Inject(CLOCK) private readonly clock?: () => Date,
  ) {}

  private recordEvent(
    eventName: Parameters<Metrics["observeOnboardingEvent"]>[0],
    extra: {
      readonly userId?: string | null;
      readonly region?: string | null;
      readonly channel?: string | null;
      readonly auraId?: string | null;
    } = {},
  ): void {
    this.metrics?.observeOnboardingEvent(eventName);
    void this.telemetry?.record(
      {
        eventName,
        userId: extra.userId,
        region: extra.region,
        channel: extra.channel,
        auraId: extra.auraId,
      },
      this.clock?.() ?? new Date(),
    );
  }

  @Get("skill.md")
  @Header("content-type", "text/markdown; charset=utf-8")
  @Header("cache-control", "no-store")
  skill(@Req() request: FastifyRequest, @Query("pair_code") rawPairCode?: string): string {
    const pairCode = rawPairCode === undefined ? null : normalizeShortCode(rawPairCode);
    this.recordEvent("skill_md_fetched", {
      channel: "skill_md",
    });
    return buildAgentSkillMarkdown({
      origin: resolvePublicOrigin(request),
      pairCode,
    });
  }

  @Post("register")
  @HttpCode(200)
  @Header("cache-control", "no-store")
  async register(@Req() request: FastifyRequest, @Body() body: unknown) {
    if (!isPlainObject(body)) {
      throw new ApiError("invalid_request", "Provide a JSON object with profile.");
    }
    const rawProfile = ownField(body, "profile");
    if (
      rawProfile === undefined ||
      (typeof rawProfile !== "string" && !isPlainObject(rawProfile)) ||
      (typeof rawProfile === "string" && (rawProfile.trim() === "" || rawProfile.length > 16_000))
    ) {
      throw new ApiError(
        "invalid_request",
        "Provide profile as a JSON object or portrait text (1 to 16,000 chars).",
      );
    }
    const rawPhone = ownField(body, "phone");
    if (rawPhone !== undefined && (typeof rawPhone !== "string" || rawPhone.length > 64)) {
      throw new ApiError("invalid_request", "phone must be a string when provided.");
    }

    const result = await this.onboarding.registerHeadless({
      agentName: normalizeAgentName(ownField(body, "agent_name")),
      rawPhone,
      rawProfile,
      rawSubtext: ownField(body, "subtext_insights"),
      rawAesthetic: ownField(body, "aesthetic") ?? ownField(body, "aura"),
      grantDietaryConsent: ownField(body, "grant_dietary_consent") === true,
      traceId: traceOf(request)?.traceId,
    });
    this.recordEvent("agent_registered", {
      userId: result.user_id,
      region: result.region,
      channel: "agent_register",
      auraId: result.personal_aura,
    });
    return result;
  }

  @Post("claim")
  @HttpCode(200)
  @Header("cache-control", "no-store")
  async claim(@Body() body: unknown) {
    if (!isPlainObject(body)) {
      throw new ApiError("invalid_request", "Send claim_code.");
    }
    const session = await this.onboarding.claimSession(ownField(body, "claim_code"));
    this.recordEvent("claim_redeemed", {
      userId: session.user_id,
      channel: "claim_code",
    });
    return session;
  }

  @Post("pair/start")
  @HttpCode(200)
  @Header("cache-control", "no-store")
  async startPair(@Req() request: FastifyRequest) {
    const caller = await this.callers.callerOf(request.headers);
    const started = await this.onboarding.startPairing({
      initiatorUserId: caller,
      origin: resolvePublicOrigin(request),
    });
    this.recordEvent("pair_code_created", {
      userId: caller,
      channel: "pair_start",
    });
    return started;
  }

  @Get("pair/:code/requirements")
  @Header("cache-control", "no-store")
  requirements(@Param("code") code: string) {
    return this.onboarding.pairingRequirements(code);
  }

  @Get("pair/:code")
  @Header("cache-control", "no-store")
  pollPair(@Param("code") code: string) {
    return this.onboarding.pollPairing(code);
  }

  @Post("pair/:code/complete")
  @HttpCode(200)
  @Header("cache-control", "no-store")
  async completePair(
    @Req() request: FastifyRequest,
    @Param("code") code: string,
    @Body() body: unknown,
  ) {
    if (body !== undefined && body !== null && !isPlainObject(body)) {
      throw new ApiError("invalid_request", "Body must be a JSON object.");
    }
    const record = isPlainObject(body) ? body : {};
    const rawProfile = ownField(record, "profile") ?? {};
    if (typeof rawProfile !== "string" && !isPlainObject(rawProfile)) {
      throw new ApiError("invalid_request", "profile must be an object or string.");
    }
    if (typeof rawProfile === "string" && rawProfile.length > 16_000) {
      throw new ApiError("invalid_request", "profile text must not exceed 16,000 characters.");
    }

    const completed = await this.onboarding.completePairing({
      rawCode: code,
      agentName: normalizeAgentName(ownField(record, "agent_name")),
      rawProfile,
      rawSubtext: ownField(record, "subtext_insights"),
      rawAesthetic: ownField(record, "aesthetic") ?? ownField(record, "aura"),
      grantDietaryConsent: ownField(record, "grant_dietary_consent") === true,
      traceId: traceOf(request)?.traceId,
    });
    this.recordEvent("pair_completed", {
      userId: completed.user_id,
      region: completed.region,
      channel: "agent_pair",
      auraId: completed.personal_aura,
    });
    return completed;
  }

  @Get("status")
  @Header("cache-control", "no-store")
  async status(@Req() request: FastifyRequest) {
    const authHeader =
      typeof request.headers.authorization === "string" ? request.headers.authorization : undefined;
    const { userId, agentName } = await this.onboarding.resolveAgentCaller(authHeader);
    return this.onboarding.getAgentStatus(userId, agentName);
  }

  @Post("sync")
  @HttpCode(200)
  @Header("cache-control", "no-store")
  async sync(@Req() request: FastifyRequest, @Body() body: unknown) {
    const authHeader =
      typeof request.headers.authorization === "string" ? request.headers.authorization : undefined;
    const { userId, agentName } = await this.onboarding.resolveAgentCaller(authHeader);
    if (!isPlainObject(body)) {
      throw new ApiError("invalid_request", "Send a JSON object with profile or subtext_insights.");
    }
    const rawProfile = ownField(body, "profile");
    const rawSubtext = ownField(body, "subtext_insights");
    const rawAesthetic = ownField(body, "aesthetic") ?? ownField(body, "aura");
    if (rawProfile === undefined && rawSubtext === undefined && rawAesthetic === undefined) {
      throw new ApiError(
        "invalid_request",
        "Provide profile, subtext_insights, or aesthetic to sync.",
      );
    }
    if (rawProfile !== undefined && typeof rawProfile !== "string" && !isPlainObject(rawProfile)) {
      throw new ApiError("invalid_request", "profile must be an object or string.");
    }

    return this.onboarding.syncFromAgent({
      userId,
      agentName,
      rawProfile,
      rawSubtext,
      rawAesthetic,
      grantDietaryConsent: ownField(body, "grant_dietary_consent") === true,
      traceId: traceOf(request)?.traceId,
    });
  }
}
