import { timingSafeEqual } from "node:crypto";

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
  Req,
} from "@nestjs/common";
import type { CheckinMethod, CheckinPassView, CheckinRepository } from "@serendipity/db";
import type { ProductTelemetryRepository } from "@serendipity/db/telemetry";
import type { FastifyRequest } from "fastify";

import { isPlainObject, ownField } from "./body.js";
import type { Callers } from "./callers.js";
import { isUuid } from "./callers.js";
import { ApiError } from "./errors.js";
import type { Metrics } from "./metrics.js";
import { CALLERS, CHECKINS, CHECKIN_SECRET, CLOCK, METRICS, TELEMETRY } from "./tokens.js";
import { traceOf } from "./tracing.js";

const CHECKIN_METHODS = new Set<CheckinMethod>([
  "qr",
  "staff_manual",
  "sms_fallback",
  "paper_fallback",
]);

function codesMatch(given: string, expected: string): boolean {
  const left = Buffer.from(given, "utf8");
  const right = Buffer.from(expected, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

function serializePass(pass: CheckinPassView) {
  return {
    date_id: pass.dateId,
    date_state: pass.dateState,
    my_checked_in: pass.myCheckedIn,
    both_checked_in: pass.bothCheckedIn,
    revealed: pass.revealed,
    checkin_code: pass.checkinCode,
    starts_at: pass.startsAt?.toISOString() ?? null,
    venue_name: pass.venueName,
    venue_address: pass.venueAddress,
  };
}

@Controller("v1/dates")
export class CheckinController {
  constructor(
    @Inject(CHECKINS) private readonly checkins: CheckinRepository,
    @Inject(CHECKIN_SECRET) private readonly secret: string,
    @Inject(CALLERS) private readonly callers: Callers,
    @Inject(CLOCK) private readonly clock: () => Date,
    @Optional() @Inject(METRICS) private readonly metrics?: Metrics,
    @Optional() @Inject(TELEMETRY) private readonly telemetry?: ProductTelemetryRepository,
  ) {}

  private async caller(request: FastifyRequest): Promise<string> {
    const caller = await this.callers.callerOf(request.headers);
    if (caller === null) throw new ApiError("unauthenticated");
    return caller;
  }

  @Get(":id/checkin")
  @Header("cache-control", "no-store")
  async getPass(@Req() request: FastifyRequest, @Param("id") id: string) {
    const caller = await this.caller(request);
    if (!isUuid(id)) throw new ApiError("not_found");
    const pass = await this.checkins.passForUserDate(caller, id, this.secret);
    if (pass === null) throw new ApiError("not_found");
    return serializePass(pass);
  }

  @Post(":id/checkin")
  @HttpCode(200)
  @Header("cache-control", "no-store")
  async submit(@Req() request: FastifyRequest, @Param("id") id: string, @Body() body: unknown) {
    const caller = await this.caller(request);
    if (!isUuid(id)) throw new ApiError("not_found");
    if (!isPlainObject(body)) {
      throw new ApiError("invalid_request", "Provide the venue check-in code.");
    }
    const code = ownField(body, "code");
    if (typeof code !== "string" || code.trim() === "" || code.length > 32) {
      throw new ApiError("invalid_request", "Provide the 6-digit venue check-in code.");
    }
    const rawMethod = ownField(body, "method");
    if (
      rawMethod !== undefined &&
      (typeof rawMethod !== "string" || !CHECKIN_METHODS.has(rawMethod as CheckinMethod))
    ) {
      throw new ApiError("invalid_request", "Invalid check-in method.");
    }
    const method: CheckinMethod = rawMethod === undefined ? "qr" : (rawMethod as CheckinMethod);

    const current = await this.checkins.passForUserDate(caller, id, this.secret);
    if (current === null) throw new ApiError("not_found");
    if (!codesMatch(code.trim(), current.checkinCode)) {
      throw new ApiError("invalid_code", "The check-in code does not match.");
    }

    const trace = traceOf(request);
    const now = this.clock();
    const outcome = await this.checkins.checkIn(
      caller,
      id,
      method,
      this.secret,
      now,
      trace === undefined ? {} : { traceId: trace.traceId },
    );
    if (outcome.kind === "not_found") throw new ApiError("not_found");
    if (outcome.kind === "wrong_state") {
      throw new ApiError("conflict", "Check-in opens after the date is confirmed.");
    }
    if (!current.myCheckedIn && outcome.pass.myCheckedIn) {
      this.metrics?.observeOnboardingEvent("date_checked_in");
      void this.telemetry?.record({ eventName: "date_checked_in", userId: caller }, now);
    }
    if (!current.revealed && outcome.pass.revealed) {
      this.metrics?.observeOnboardingEvent("date_revealed");
      void this.telemetry?.record({ eventName: "date_revealed", userId: caller }, now);
    }
    return serializePass(outcome.pass);
  }
}
