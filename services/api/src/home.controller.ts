import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Optional,
  Post,
  Req,
} from "@nestjs/common";
import type {
  AgentMemoryRepository,
  HomeRepository,
  HomeSnapshot,
  ProfileRepository,
} from "@serendipity/db";
import {
  DEFAULT_SAFETY_BADGE,
  PRE_CONNECT_AURA,
  isCuratedAuraId,
  isPersonalAuraId,
} from "@serendipity/invitations";
import type { PersonalAuraId } from "@serendipity/invitations";
import {
  LATENT_AXES,
  isSafeDateTimeWindow,
  resolveCounterpartAuraFallback,
  resolvePersonalAura,
} from "@serendipity/matching";
import type { LatentAxis, SubtextSignal } from "@serendipity/matching";
import { NO_FACTS, missingForScheduling } from "@serendipity/profile";
import type { FastifyRequest } from "fastify";

import { isPlainObject, ownField } from "./body.js";
import type { Callers } from "./callers.js";
import { ApiError } from "./errors.js";
import { AGENT_MEMORY, CALLERS, CLOCK, HOME, PROFILE } from "./tokens.js";

const PLATFORMS = new Set(["ios", "android", "web"]);

@Controller("v1")
export class HomeController {
  constructor(
    @Inject(HOME) private readonly homeRepo: HomeRepository,
    @Inject(CALLERS) private readonly callers: Callers,
    @Inject(CLOCK) private readonly clock: () => Date,
    @Optional() @Inject(PROFILE) private readonly profiles?: ProfileRepository,
    @Optional() @Inject(AGENT_MEMORY) private readonly memory?: AgentMemoryRepository,
  ) {}

  private async caller(request: FastifyRequest): Promise<string> {
    const caller = await this.callers.callerOf(request.headers);
    if (caller === null) throw new ApiError("unauthenticated");
    return caller;
  }

  private async resolveCallerAura(caller: string, snapshot: HomeSnapshot): Promise<PersonalAuraId> {
    if (isPersonalAuraId(snapshot.personalAura)) {
      return snapshot.personalAura;
    }
    if (this.profiles === undefined && this.memory === undefined) {
      return snapshot.me.profileApproved ? resolvePersonalAura({}) : PRE_CONNECT_AURA;
    }
    const [approved, draft, subtextMems, semanticMems, posterior] = await Promise.all([
      this.profiles?.approved(caller) ?? Promise.resolve(undefined),
      this.profiles?.draft(caller) ?? Promise.resolve(undefined),
      this.memory?.listMemories(caller, { tier: "subtext", limit: 16 }) ?? Promise.resolve([]),
      this.memory?.listMemories(caller, { tier: "semantic", limit: 8 }) ?? Promise.resolve([]),
      this.memory?.getPosterior(caller) ?? Promise.resolve(null),
    ]);
    const facts = approved?.facts ?? draft?.facts;
    const hasFacts = facts !== undefined && facts.size > 0;
    const hasMemories = subtextMems.length > 0 || semanticMems.length > 0;
    if (!snapshot.me.profileApproved && !hasFacts && !hasMemories) {
      return PRE_CONNECT_AURA;
    }
    const subtext: SubtextSignal[] = subtextMems
      .filter((m) => (LATENT_AXES as readonly string[]).includes(m.axis))
      .map((m) => ({
        axis: m.axis as LatentAxis,
        signalWeight: m.signalWeight,
        confidence: m.confidence,
      }));
    const aestheticHint = semanticMems.find((m) => m.axis === "personal_aura")?.summaryRedacted;
    return resolvePersonalAura({
      facts,
      subtext,
      posterior,
      aestheticHint,
    });
  }

  private async resolveSchedulingMissing(
    caller: string,
    snapshot: HomeSnapshot,
  ): Promise<readonly string[]> {
    if (snapshot.schedulingMissing !== undefined) {
      return snapshot.schedulingMissing;
    }
    if (this.profiles !== undefined) {
      const approved = await this.profiles.approved(caller);
      return missingForScheduling(approved?.facts ?? NO_FACTS);
    }
    return [];
  }

  @Get("home")
  @Header("cache-control", "no-store")
  async home(@Req() request: FastifyRequest): Promise<HomeSnapshot> {
    const caller = await this.caller(request);
    const snapshot = await this.homeRepo.forUser(caller, this.clock());
    if (snapshot === null) throw new ApiError("not_found");
    const soulMirrorInsight = snapshot.soulMirrorInsight ?? null;
    const [personalAura, schedulingMissing] = await Promise.all([
      this.resolveCallerAura(caller, snapshot),
      this.resolveSchedulingMissing(caller, snapshot),
    ]);
    if (snapshot.upcoming === null) {
      return {
        ...snapshot,
        personalAura,
        soulMirrorInsight,
        schedulingMissing,
      };
    }
    const up = snapshot.upcoming;
    // Do not reintroduce fallback compatibility prose on a deliberately minimal card.
    if (up.meeting !== undefined) {
      return { ...snapshot, personalAura, soulMirrorInsight, schedulingMissing };
    }
    const isZh = up.currency === "CNY";
    const tz = up.timeZone || (isZh ? "Asia/Shanghai" : "America/New_York");
    const startsAtDate = new Date(up.startsAt);
    const endsAtIso = up.endsAt ?? new Date(startsAtDate.getTime() + 60 * 60 * 1_000).toISOString();
    const chemistryArchetype = up.chemistryArchetype ?? "deep_resonance";
    const counterpartAura = isCuratedAuraId(up.counterpartAura)
      ? up.counterpartAura
      : resolveCounterpartAuraFallback({
          dateId: up.id,
          viewerAura: personalAura,
          chemistryArchetype,
        });
    return {
      ...snapshot,
      personalAura,
      soulMirrorInsight,
      schedulingMissing,
      upcoming: {
        ...up,
        endsAt: endsAtIso,
        venueCategory: up.venueCategory ?? "public_cafe",
        venueNeighborhood: up.venueNeighborhood ?? null,
        isPublicSpace: true,
        safetyBadge: up.safetyBadge ?? DEFAULT_SAFETY_BADGE,
        safeHoursVerified:
          up.safeHoursVerified ?? isSafeDateTimeWindow(startsAtDate, new Date(endsAtIso), tz),
        chemistryArchetype,
        counterpartAura,
        icebreakerQuestion:
          up.icebreakerQuestion ??
          (isZh
            ? "破冰一问：最近有没有哪件小事，让你觉得生活节奏慢下来、整个人都很放松？"
            : "If you had three uninterrupted hours on a Saturday afternoon in the city, where would you wander?"),
        matchReasons:
          up.matchReasons !== undefined && up.matchReasons.length > 0
            ? up.matchReasons
            : isZh
              ? [
                  "同城认证公共安全空间 · 10:00–21:30 安全时段",
                  "双方核心关系期待与时间节奏双向契合",
                  "60 分钟轻松微约会 · 各自 AA 零负担",
                ]
              : [
                  "Verified public bookshop & café · 10:00–21:30 daytime & early-evening window",
                  "Mutually aligned relationship goals and weekly rhythm",
                  "Unhurried 60-minute micro-date · zero-pressure split AA",
                ],
      },
    };
  }

  @Post("me/push-token")
  @HttpCode(204)
  @Header("cache-control", "no-store")
  async registerPushToken(@Req() request: FastifyRequest, @Body() body: unknown): Promise<void> {
    const caller = await this.caller(request);
    if (!isPlainObject(body)) {
      throw new ApiError("invalid_request", "Send platform and token.");
    }
    const platform = ownField(body, "platform");
    const token = ownField(body, "token");
    if (
      typeof platform !== "string" ||
      !PLATFORMS.has(platform) ||
      typeof token !== "string" ||
      token.trim().length < 1 ||
      token.length > 512
    ) {
      throw new ApiError("invalid_request", "Send a valid platform and push token.");
    }
    await this.homeRepo.registerPushToken(
      caller,
      platform as "ios" | "android" | "web",
      token.trim(),
      this.clock(),
    );
  }
}
