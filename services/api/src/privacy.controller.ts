import {
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Req,
} from "@nestjs/common";
import { CONSENT_POLICY_VERSION, SCOPES } from "@serendipity/consent";
import type { ScopeId } from "@serendipity/consent";
import type { ConsentAdminRepository } from "@serendipity/db";
import { PrivacyError } from "@serendipity/privacy";
import type { PrivacyService } from "@serendipity/privacy";
import type { FastifyRequest } from "fastify";

import type { Callers } from "./callers.js";
import { ApiError } from "./errors.js";
import { CALLERS, CLOCK, CONSENT_ADMIN, PRIVACY_SERVICE } from "./tokens.js";
import { traceOf } from "./tracing.js";

function isScopeId(value: string): value is ScopeId {
  return Object.hasOwn(SCOPES, value);
}

@Controller("v1/privacy")
export class PrivacyController {
  constructor(
    @Inject(CONSENT_ADMIN) private readonly consents: ConsentAdminRepository,
    @Inject(PRIVACY_SERVICE) private readonly privacy: PrivacyService,
    @Inject(CALLERS) private readonly callers: Callers,
    @Inject(CLOCK) private readonly clock: () => Date,
  ) {}

  private async caller(request: FastifyRequest): Promise<string> {
    const caller = await this.callers.callerOf(request.headers);
    if (caller === null) throw new ApiError("unauthenticated");
    return caller;
  }

  private context(request: FastifyRequest): { traceId?: string } {
    const trace = traceOf(request);
    return trace === undefined ? {} : { traceId: trace.traceId };
  }

  @Get("consents")
  @Header("cache-control", "no-store")
  async listConsents(@Req() request: FastifyRequest) {
    const caller = await this.caller(request);
    const scopes = await this.consents.listForUser(caller);
    return {
      policy_version: CONSENT_POLICY_VERSION,
      scopes: scopes.map((s) => ({
        scope: s.scope,
        version: s.version,
        minimum_version: s.minimumVersion,
        description: s.description,
        granted: s.granted,
        granted_at: s.grantedAt?.toISOString() ?? null,
      })),
    };
  }

  @Put("consents/:scope")
  @Header("cache-control", "no-store")
  async grant(@Req() request: FastifyRequest, @Param("scope") scope: string) {
    const caller = await this.caller(request);
    if (!isScopeId(scope)) throw new ApiError("not_found");
    const updated = await this.consents.grant(caller, scope, this.clock(), this.context(request));
    return {
      scope: updated.scope,
      version: updated.version,
      granted: updated.granted,
      granted_at: updated.grantedAt?.toISOString() ?? null,
    };
  }

  @Delete("consents/:scope")
  @Header("cache-control", "no-store")
  async revoke(@Req() request: FastifyRequest, @Param("scope") scope: string) {
    const caller = await this.caller(request);
    if (!isScopeId(scope)) throw new ApiError("not_found");
    const updated = await this.consents.revoke(caller, scope, this.clock(), this.context(request));
    return {
      scope: updated.scope,
      version: updated.version,
      granted: updated.granted,
      granted_at: updated.grantedAt?.toISOString() ?? null,
    };
  }

  @Post("export")
  @HttpCode(200)
  @Header("cache-control", "no-store")
  async exportData(@Req() request: FastifyRequest) {
    const caller = await this.caller(request);
    try {
      return await this.privacy.exportForSelf(caller);
    } catch (error) {
      if (error instanceof PrivacyError && error.code === "not_found") {
        throw new ApiError("not_found");
      }
      throw error;
    }
  }

  @Post("delete")
  @HttpCode(202)
  @Header("cache-control", "no-store")
  async requestDeletion(@Req() request: FastifyRequest) {
    const caller = await this.caller(request);
    try {
      const receipt = await this.privacy.requestDeletionForSelf(caller);
      return {
        id: receipt.id,
        status: receipt.status,
        requested_at: receipt.requestedAt.toISOString(),
        completed_at: receipt.completedAt?.toISOString() ?? null,
      };
    } catch (error) {
      if (error instanceof PrivacyError && error.code === "not_found") {
        throw new ApiError("not_found");
      }
      throw error;
    }
  }

  @Get("delete")
  @Header("cache-control", "no-store")
  async deletionStatus(@Req() request: FastifyRequest) {
    const caller = await this.caller(request);
    const receipt = await this.privacy.deletionStatusForSelf(caller);
    return {
      deletion:
        receipt === null
          ? null
          : {
              id: receipt.id,
              status: receipt.status,
              requested_at: receipt.requestedAt.toISOString(),
              completed_at: receipt.completedAt?.toISOString() ?? null,
            },
    };
  }
}
