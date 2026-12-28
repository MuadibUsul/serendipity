import { FAKE_PROVIDER } from "./fake.js";
import { CallbackRejected, readResult, verifyCallbackSignature } from "./provider.js";
import type { IdentityProvider, VerificationResult, VerificationSession } from "./provider.js";

export interface HttpIdentityOptions {
  readonly name: string;
  readonly endpoint: string;
  readonly apiKey: string;
  readonly callbackSecret: string;
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
}

const REF = /^[A-Za-z0-9_-]{8,128}$/;

function parseStartBody(body: unknown): VerificationSession {
  if (typeof body !== "object" || body === null) {
    throw new Error("identity provider returned malformed session");
  }
  const fields = body as Record<string, unknown>;
  const providerRef = fields["provider_ref"];
  const url = fields["url"];
  const rawExpires = fields["expires_at"];
  if (
    typeof providerRef !== "string" ||
    !REF.test(providerRef) ||
    typeof url !== "string" ||
    !url.startsWith("https://") ||
    typeof rawExpires !== "string"
  ) {
    throw new Error("identity provider returned incomplete session");
  }
  const expiresAt = new Date(rawExpires);
  if (Number.isNaN(expiresAt.getTime())) {
    throw new Error("identity provider returned invalid expiry");
  }
  return { providerRef, url, expiresAt };
}

function signatureHeader(
  headers: Readonly<Record<string, string | undefined>>,
): string | undefined {
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === "x-signature") return value;
  }
  return undefined;
}

/**
 * Production HTTP adapter for third-party KYC / age verification services.
 * Strictly strips any PII (names, ID numbers, birth dates) via `readResult`
 * and verifies HMAC-SHA256 callback signatures with replay protection.
 */
export function createHttpIdentityProvider(options: HttpIdentityOptions): IdentityProvider {
  const name = options.name.trim();
  const root = options.endpoint.trim().replace(/\/+$/, "");
  if (name === "" || name === FAKE_PROVIDER) {
    throw new Error("identity provider requires a non-fake name");
  }
  if (root === "" || options.apiKey.trim() === "" || options.callbackSecret.trim() === "") {
    throw new Error("identity provider endpoint, apiKey and callbackSecret are required");
  }
  const timeoutMs = options.timeoutMs ?? 5_000;
  const fetchImpl = options.fetchImpl ?? fetch;

  return {
    name,
    async start(subject): Promise<VerificationSession> {
      const response = await fetchImpl(`${root}/sessions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          authorization: `Bearer ${options.apiKey}`,
        },
        body: JSON.stringify({ subject }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        throw new Error(`identity start failed with status ${String(response.status)}`);
      }
      return parseStartBody(await response.json());
    },

    async result(providerRef): Promise<VerificationResult> {
      const response = await fetchImpl(`${root}/sessions/${encodeURIComponent(providerRef)}`, {
        method: "GET",
        headers: {
          accept: "application/json",
          authorization: `Bearer ${options.apiKey}`,
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        throw new Error(`identity query failed with status ${String(response.status)}`);
      }
      return readResult(await response.json());
    },

    parseCallback(headers, rawBody, now): VerificationResult {
      verifyCallbackSignature(options.callbackSecret, signatureHeader(headers), rawBody, now);
      let body: unknown;
      try {
        body = JSON.parse(rawBody);
      } catch {
        throw new CallbackRejected("malformed");
      }
      return readResult(body);
    },
  };
}
