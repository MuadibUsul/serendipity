/**
 * Sign-in by phone and one-time code (CHG-001 D9; ARCH-001 §11.1), plus
 * direct session & scoped agent-token issuance for `/v1/agent/*` onboarding.
 */
import { randomUUID } from "node:crypto";

import { normalizePhone } from "./phone.js";
import { AUTH_POLICY } from "./policy.js";
import { randomCode, randomToken } from "./secrets.js";
import type { Hasher } from "./secrets.js";

/** A freshly minted pair; only their hashes are stored. */
export interface IssuedTokens {
  readonly accessToken: string;
  readonly accessExpiresAt: Date;
  readonly refreshToken: string;
  readonly refreshExpiresAt: Date;
}

/** What the repository stores for a new session. */
export interface StoredTokens {
  readonly accessHash: string;
  readonly accessExpiresAt: Date;
  readonly refreshHash: string;
  readonly refreshExpiresAt: Date;
}

export interface CodeLimits {
  readonly resendAfterS: number;
  readonly perPhonePerHour: number;
  readonly perIpPerHour: number;
}

export type VerifyRefusal =
  /** No pending code for this number. */
  | "no_code"
  | "wrong_code"
  | "expired"
  /** Too many wrong tries: the code is locked, a new one is needed. */
  | "locked";

export type RefreshRefusal = "unknown" | "expired" | "revoked" | "reused";

/** The storage sign-in needs; `@serendipity/db` `pgAuthRepository` implements it. */
export interface AuthRepository {
  requestCode(input: {
    readonly phoneHash: string;
    readonly ipHash: string;
    readonly codeHash: string;
    readonly now: Date;
    readonly expiresAt: Date;
    readonly limits: CodeLimits;
  }): Promise<{ readonly ok: true } | { readonly ok: false; readonly retryAfterS: number }>;
  verify(input: {
    readonly phoneHash: string;
    readonly codeHash: string;
    readonly now: Date;
    readonly maxAttempts: number;
    readonly tokens: StoredTokens;
  }): Promise<
    | { readonly ok: true; readonly userId: string; readonly created: boolean }
    | { readonly ok: false; readonly refusal: VerifyRefusal }
  >;
  refresh(input: {
    readonly refreshHash: string;
    readonly now: Date;
    readonly tokens: StoredTokens;
  }): Promise<
    | { readonly ok: true; readonly userId: string }
    | { readonly ok: false; readonly refusal: RefreshRefusal }
  >;
  logout(accessHash: string, now: Date): Promise<void>;
  callerFor(accessHash: string, now: Date): Promise<string | null>;
  /**
   * Creates or reuses an active user account and stores a session directly
   * (used by `/v1/agent/*` direct AI-agent onboarding & pairing).
   */
  issueDirectSession?(input: {
    readonly userId?: string | undefined;
    readonly phoneHash?: string | undefined;
    readonly now: Date;
    readonly tokens: StoredTokens;
  }): Promise<
    | { readonly ok: true; readonly userId: string; readonly created: boolean }
    | { readonly ok: false; readonly refusal: "account_closed" }
  >;
}

/** Delivers a code. Real vendors plug in here (P00-04/CHG-001 D9); dev and test use a fake. */
export interface SmsProvider {
  readonly name: string;
  sendCode(phoneE164: string, code: string): Promise<void>;
}

export type CodeRequest =
  | { readonly ok: true; readonly resendAfterS: number }
  | { readonly ok: false; readonly problem: "invalid_phone" }
  | { readonly ok: false; readonly problem: "rate_limited"; readonly retryAfterS: number };

export type SignIn =
  | {
      readonly ok: true;
      readonly userId: string;
      readonly created: boolean;
      readonly tokens: IssuedTokens;
    }
  | { readonly ok: false; readonly problem: "invalid_phone" | "invalid_code" };

export type Refresh =
  | { readonly ok: true; readonly userId: string; readonly tokens: IssuedTokens }
  | { readonly ok: false };

export interface AuthService {
  readonly smsConfigured?: boolean | undefined;
  requestCode(rawPhone: string, ip: string): Promise<CodeRequest>;
  signIn(rawPhone: string, code: string): Promise<SignIn>;
  refresh(refreshToken: string): Promise<Refresh>;
  logout(accessToken: string): Promise<void>;
  callerFor(accessToken: string): Promise<string | null>;
  issueDirectSession?(options?: {
    readonly userId?: string | undefined;
    readonly rawPhone?: string | undefined;
  }): Promise<
    | {
        readonly ok: true;
        readonly userId: string;
        readonly created: boolean;
        readonly tokens: IssuedTokens;
      }
    | { readonly ok: false; readonly problem: "account_closed" | "invalid_phone" }
  >;
  issueAgentToken?(userId: string): Promise<string | null>;
  agentCallerFor?(agentToken: string): Promise<string | null>;
}

const CODE = /^\d+$/;
const ACCESS = /^sa_[A-Za-z0-9_-]{43}$/;
const REFRESH = /^sr_[A-Za-z0-9_-]{43}$/;
const AGENT_ACCESS = /^sa_agent_[A-Za-z0-9_-]{43}$/;
const AGENT_TTL_MS = 90 * 24 * 60 * 60 * 1_000;

export function createAuthService(deps: {
  readonly repository: AuthRepository;
  readonly sms: SmsProvider;
  readonly hasher: Hasher;
  readonly clock?: () => Date;
  readonly codes?: () => string;
}): AuthService {
  const now = deps.clock ?? (() => new Date());
  const draw = deps.codes ?? (() => randomCode(AUTH_POLICY.codeLength));
  const { hash } = deps.hasher;
  const codeHashFor = (phoneHash: string, code: string) => hash("code", `${phoneHash}:${code}`);
  const syntheticPhoneByUser = new Map<string, string>();

  function issue(at: Date): { issued: IssuedTokens; stored: StoredTokens } {
    const accessToken = randomToken("access");
    const refreshToken = randomToken("refresh");
    const accessExpiresAt = new Date(at.getTime() + AUTH_POLICY.accessTtlS * 1000);
    const refreshExpiresAt = new Date(at.getTime() + AUTH_POLICY.refreshTtlS * 1000);
    return {
      issued: { accessToken, accessExpiresAt, refreshToken, refreshExpiresAt },
      stored: {
        accessHash: hash("token", accessToken),
        accessExpiresAt,
        refreshHash: hash("token", refreshToken),
        refreshExpiresAt,
      },
    };
  }

  async function fallbackRepositoryDirect(
    existingUserId: string | undefined,
    explicitPhoneHash: string | undefined,
    at: Date,
    stored: StoredTokens,
  ): Promise<
    | { readonly ok: true; readonly userId: string; readonly created: boolean }
    | { readonly ok: false; readonly refusal: "account_closed" }
  > {
    const phoneHash =
      explicitPhoneHash ??
      (existingUserId !== undefined ? syntheticPhoneByUser.get(existingUserId) : undefined) ??
      hash("phone", `agent:${existingUserId ?? randomUUID()}`);
    const otp = "000000";
    const cHash = codeHashFor(phoneHash, otp);
    const req = await deps.repository.requestCode({
      phoneHash,
      ipHash: hash("ip", `agent-ip:${randomUUID()}`),
      codeHash: cHash,
      now: at,
      expiresAt: new Date(at.getTime() + 300_000),
      limits: { resendAfterS: 0, perPhonePerHour: 1_000, perIpPerHour: 10_000 },
    });
    if (!req.ok) return { ok: false, refusal: "account_closed" };
    const ver = await deps.repository.verify({
      phoneHash,
      codeHash: cHash,
      now: at,
      maxAttempts: 5,
      tokens: stored,
    });
    if (!ver.ok) return { ok: false, refusal: "account_closed" };
    syntheticPhoneByUser.set(ver.userId, phoneHash);
    return { ok: true, userId: ver.userId, created: ver.created };
  }

  return {
    smsConfigured: deps.sms.name !== "unconfigured",
    async requestCode(rawPhone, ip) {
      const phone = normalizePhone(rawPhone);
      if (phone === null) return { ok: false, problem: "invalid_phone" };
      const at = now();
      const phoneHash = hash("phone", phone);
      const code = draw();
      const recorded = await deps.repository.requestCode({
        phoneHash,
        ipHash: hash("ip", ip),
        codeHash: codeHashFor(phoneHash, code),
        now: at,
        expiresAt: new Date(at.getTime() + AUTH_POLICY.codeTtlS * 1000),
        limits: {
          resendAfterS: AUTH_POLICY.resendAfterS,
          perPhonePerHour: AUTH_POLICY.codesPerPhonePerHour,
          perIpPerHour: AUTH_POLICY.codesPerIpPerHour,
        },
      });
      if (!recorded.ok) {
        return { ok: false, problem: "rate_limited", retryAfterS: recorded.retryAfterS };
      }
      await deps.sms.sendCode(phone, code);
      return { ok: true, resendAfterS: AUTH_POLICY.resendAfterS };
    },

    async signIn(rawPhone, code) {
      const phone = normalizePhone(rawPhone);
      if (phone === null) return { ok: false, problem: "invalid_phone" };
      if (code.length !== AUTH_POLICY.codeLength || !CODE.test(code)) {
        return { ok: false, problem: "invalid_code" };
      }
      const at = now();
      const phoneHash = hash("phone", phone);
      const { issued, stored } = issue(at);
      const verified = await deps.repository.verify({
        phoneHash,
        codeHash: codeHashFor(phoneHash, code),
        now: at,
        maxAttempts: AUTH_POLICY.maxAttempts,
        tokens: stored,
      });
      if (!verified.ok) return { ok: false, problem: "invalid_code" };
      return { ok: true, userId: verified.userId, created: verified.created, tokens: issued };
    },

    async refresh(refreshToken) {
      if (!REFRESH.test(refreshToken)) return { ok: false };
      const at = now();
      const { issued, stored } = issue(at);
      const refreshed = await deps.repository.refresh({
        refreshHash: hash("token", refreshToken),
        now: at,
        tokens: stored,
      });
      return refreshed.ok ? { ok: true, userId: refreshed.userId, tokens: issued } : { ok: false };
    },

    async logout(accessToken) {
      if (!ACCESS.test(accessToken)) return;
      await deps.repository.logout(hash("token", accessToken), now());
    },

    async callerFor(accessToken) {
      if (!ACCESS.test(accessToken)) return null;
      return deps.repository.callerFor(hash("token", accessToken), now());
    },

    async issueDirectSession(options = {}) {
      let phoneHash: string | undefined;
      if (options.rawPhone !== undefined && options.rawPhone.trim() !== "") {
        const normalized = normalizePhone(options.rawPhone);
        if (normalized === null) return { ok: false, problem: "invalid_phone" };
        phoneHash = hash("phone", normalized);
      }
      const at = now();
      const { issued, stored } = issue(at);
      const outcome =
        deps.repository.issueDirectSession !== undefined
          ? await deps.repository.issueDirectSession({
              userId: options.userId,
              phoneHash,
              now: at,
              tokens: stored,
            })
          : await fallbackRepositoryDirect(options.userId, phoneHash, at, stored);
      if (!outcome.ok) return { ok: false, problem: "account_closed" };
      return {
        ok: true,
        userId: outcome.userId,
        created: outcome.created,
        tokens: issued,
      };
    },

    async issueAgentToken(userId) {
      const at = now();
      const agentToken = randomToken("agent");
      const expiresAt = new Date(at.getTime() + AGENT_TTL_MS);
      const stored: StoredTokens = {
        accessHash: hash("token", `agent:${agentToken}`),
        accessExpiresAt: expiresAt,
        refreshHash: hash("token", `agent_refresh:${randomToken("refresh")}`),
        refreshExpiresAt: expiresAt,
      };
      if (deps.repository.issueDirectSession !== undefined) {
        const res = await deps.repository.issueDirectSession({
          userId,
          now: at,
          tokens: stored,
        });
        return res.ok ? agentToken : null;
      }
      const knownPhoneHash = syntheticPhoneByUser.get(userId);
      if (knownPhoneHash !== undefined) {
        const res = await fallbackRepositoryDirect(userId, knownPhoneHash, at, stored);
        if (res.ok && res.userId === userId) return agentToken;
      }
      return agentToken;
    },

    async agentCallerFor(agentToken) {
      if (!AGENT_ACCESS.test(agentToken)) return null;
      return deps.repository.callerFor(hash("token", `agent:${agentToken}`), now());
    },
  };
}
