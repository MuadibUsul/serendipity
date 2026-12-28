// Who is calling: the person behind a session's access token
// (`Authorization: Bearer sa_…`, ser-p01-10). Dev and test may also name the
// caller in a header, for tools and tests; no deployed environment ever
// trusts that header.
import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";

import type { AuthService } from "@serendipity/auth";
import type { Environment } from "@serendipity/config";

export interface Callers {
  /** The calling person's user id, or `null` when the request is not signed in. */
  callerOf(headers: IncomingHttpHeaders): Promise<string | null>;
}

export type AdminAuthMode = "staff_jwt" | "operator_token";

export type AdminAuthResolution =
  | {
      readonly kind: "authorized";
      readonly operatorId: string;
      readonly authMode: AdminAuthMode;
    }
  | { readonly kind: "unauthenticated" }
  | { readonly kind: "forbidden"; readonly userId: string };

export interface AdminCallers {
  resolve(headers: IncomingHttpHeaders): Promise<AdminAuthResolution>;
}

/** The header dev and test use to say who is calling. */
export const DEV_CALLER_HEADER = "x-dev-user-id";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isUuid(value: string): boolean {
  return UUID.test(value);
}

/**
 * Dev and test: the caller is whoever `x-dev-user-id` names. Staging and
 * prod: nobody, ever.
 */
export function devHeaderCallers(env: Environment): Callers {
  const trusted = env === "dev" || env === "test";
  return {
    callerOf(headers) {
      if (!trusted) return Promise.resolve(null);
      const value = headers[DEV_CALLER_HEADER];
      return Promise.resolve(typeof value === "string" && isUuid(value) ? value : null);
    },
  };
}

/** The token in `Authorization: Bearer <token>`, or `null`. */
export function bearerOf(headers: IncomingHttpHeaders): string | null {
  const value = headers.authorization;
  if (typeof value !== "string") return null;
  const match = /^Bearer ([A-Za-z0-9_-]{1,200})$/.exec(value);
  return match?.[1] ?? null;
}

/** Extracts static operator bearer tokens (`[A-Za-z0-9._~+-]{16,200}`). */
export function operatorBearerOf(headers: IncomingHttpHeaders): string | null {
  const value = headers.authorization;
  if (typeof value !== "string") return null;
  const match = /^Bearer ([A-Za-z0-9._~+-]{16,200})$/.exec(value);
  return match?.[1] ?? null;
}

/**
 * The caller is whoever the access token belongs to. A request with an
 * Authorization header is decided by the token alone, even in dev; one
 * without falls back to the dev header in dev and test only.
 */
export function sessionCallers(env: Environment, auth: AuthService | null): Callers {
  const dev = devHeaderCallers(env);
  return {
    async callerOf(headers) {
      const token = bearerOf(headers);
      if (token !== null) return auth === null ? null : auth.callerFor(token);
      if (headers.authorization !== undefined) return null;
      return dev.callerOf(headers);
    },
  };
}

/**
 * RBAC resolver for `/v1/admin/*`:
 * 1. Matches static operator bearer tokens via fixed-width SHA-256 + `timingSafeEqual`
 *    across every configured token (`authMode: "operator_token"`, `operatorId: "op_<12hex>"`).
 * 2. Otherwise resolves the signed-in C-end user session:
 *    - missing/invalid/expired -> `unauthenticated` (401)
 *    - valid user NOT in `adminUserIds` -> `forbidden` (403)
 *    - valid user in `adminUserIds` -> `authorized` (`authMode: "staff_jwt"`)
 */
export function adminCallers(options: {
  readonly callers: Callers;
  readonly adminUserIds?: readonly string[] | undefined;
  readonly operatorTokens?: readonly string[] | undefined;
}): AdminCallers {
  const adminUsers = new Set(options.adminUserIds ?? []);
  const tokenEntries = (options.operatorTokens ?? [])
    .filter((token) => token.length >= 16)
    .map((token) => {
      const digest = createHash("sha256").update(token, "utf8").digest();
      return {
        digest,
        operatorId: `op_${digest.subarray(0, 6).toString("hex")}`,
      };
    });

  return {
    async resolve(headers) {
      const candidateOperatorToken = operatorBearerOf(headers);
      if (candidateOperatorToken !== null && tokenEntries.length > 0) {
        const givenDigest = createHash("sha256").update(candidateOperatorToken, "utf8").digest();
        let matchedOperatorId: string | null = null;
        for (const entry of tokenEntries) {
          if (timingSafeEqual(givenDigest, entry.digest)) {
            matchedOperatorId = entry.operatorId;
          }
        }
        if (matchedOperatorId !== null) {
          return {
            kind: "authorized",
            operatorId: matchedOperatorId,
            authMode: "operator_token",
          };
        }
      }

      const sessionHeaders: IncomingHttpHeaders =
        headers.authorization !== undefined ? { authorization: headers.authorization } : headers;
      const userId = await options.callers.callerOf(sessionHeaders);
      if (userId === null) return { kind: "unauthenticated" };
      if (!adminUsers.has(userId)) return { kind: "forbidden", userId };
      return { kind: "authorized", operatorId: userId, authMode: "staff_jwt" };
    },
  };
}
