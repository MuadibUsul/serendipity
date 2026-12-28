import { Body, Controller, Get, Header, HttpCode, Inject, Post, Req } from "@nestjs/common";
import { DEPLOYED } from "@serendipity/config";
import type { Environment } from "@serendipity/config";
import { CallbackRejected } from "@serendipity/identity";
import type { FakeIdentityProvider, IdentityService } from "@serendipity/identity";
import type { FastifyRequest } from "fastify";

import { ownField } from "./body.js";
import type { Callers } from "./callers.js";
import { ApiError } from "./errors.js";
import { APP_ENV, CALLERS, CLOCK, IDENTITY_SANDBOX, IDENTITY_SERVICE } from "./tokens.js";
import { traceOf } from "./tracing.js";

function readHeaders(request: FastifyRequest): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(request.headers)) {
    out[key.toLowerCase()] = Array.isArray(value) ? value[0] : value;
  }
  return out;
}

@Controller("v1/identity")
export class IdentityController {
  constructor(
    @Inject(IDENTITY_SERVICE) private readonly identity: IdentityService,
    @Inject(IDENTITY_SANDBOX) private readonly sandbox: FakeIdentityProvider | null,
    @Inject(APP_ENV) private readonly env: Environment,
    @Inject(CALLERS) private readonly callers: Callers,
    @Inject(CLOCK) private readonly clock: () => Date,
  ) {}

  private async caller(request: FastifyRequest): Promise<string> {
    const caller = await this.callers.callerOf(request.headers);
    if (caller === null) throw new ApiError("unauthenticated");
    return caller;
  }

  @Get("status")
  @Header("cache-control", "no-store")
  async status(@Req() request: FastifyRequest) {
    const caller = await this.caller(request);
    const answer = await this.identity.eligible(caller);
    return {
      eligible: answer.eligible,
      status: answer.eligible
        ? "verified"
        : answer.reason === "not_verified"
          ? "not_started"
          : "pending",
      reason: answer.eligible ? null : answer.reason,
    };
  }

  @Post("start")
  @HttpCode(200)
  @Header("cache-control", "no-store")
  async start(@Req() request: FastifyRequest) {
    const caller = await this.caller(request);
    let session;
    try {
      session = await this.identity.startVerification(caller);
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(
        "unavailable",
        "Identity verification service is temporarily unavailable.",
        { cause: error },
      );
    }
    return {
      provider_ref: session.providerRef,
      url: session.url,
      expires_at: session.expiresAt.toISOString(),
    };
  }

  @Post("webhook")
  @HttpCode(200)
  @Header("cache-control", "no-store")
  async webhook(@Req() request: FastifyRequest, @Body() body: unknown) {
    const rawBuf = (request as { rawBody?: Buffer | string }).rawBody;
    const raw =
      typeof rawBuf === "string"
        ? rawBuf
        : Buffer.isBuffer(rawBuf)
          ? rawBuf.toString("utf8")
          : typeof body === "string"
            ? body
            : JSON.stringify(body ?? {});
    const trace = traceOf(request);
    try {
      const outcome = await this.identity.handleCallback(
        readHeaders(request),
        raw,
        trace === undefined ? {} : { traceId: trace.traceId },
      );
      return { outcome };
    } catch (error) {
      if (error instanceof CallbackRejected) {
        throw new ApiError("invalid_request", `Callback rejected: ${error.reason}.`);
      }
      throw error;
    }
  }

  @Post("sandbox/complete")
  @HttpCode(200)
  @Header("cache-control", "no-store")
  async completeSandbox(@Req() request: FastifyRequest, @Body() body: unknown) {
    if (DEPLOYED.includes(this.env) || this.sandbox === null) {
      throw new ApiError("not_found");
    }
    const caller = await this.caller(request);
    const providerRef = ownField(body, "provider_ref");
    if (typeof providerRef !== "string" || providerRef === "" || providerRef.length > 128) {
      throw new ApiError("invalid_request", "provider_ref is required.");
    }
    if (this.sandbox.ownerOf(providerRef) !== caller) {
      throw new ApiError("not_found");
    }
    const ageVerified = ownField(body, "age_verified") !== false;
    const realPersonVerified = ownField(body, "real_person_verified") !== false;
    const signed = this.sandbox.complete(providerRef, this.clock(), {
      ageVerified,
      realPersonVerified,
      validDays: 365,
    });
    const trace = traceOf(request);
    const outcome = await this.identity.handleCallback(
      signed.headers,
      signed.body,
      trace === undefined ? {} : { traceId: trace.traceId },
    );
    return { outcome, verified: ageVerified && realPersonVerified };
  }
}
