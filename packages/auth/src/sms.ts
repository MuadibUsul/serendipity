import type { SmsProvider } from "./service.js";

/** The name the fake goes by; the API refuses to start in staging or prod with it. */
export const FAKE_SMS = "fake-sms";

/** The code dev sign-in always sends, so a person can sign in without a phone. */
export const DEV_CODE = "000000";

export interface FakeSms extends SmsProvider {
  /** Every code "sent", newest last: tests read them instead of a phone. */
  readonly sent: readonly { readonly phone: string; readonly code: string }[];
  /** The latest code sent to `phone`. */
  lastCodeFor(phone: string): string | undefined;
}

/** Sends nothing: keeps the codes in memory. Dev and test only. */
export function createFakeSms(): FakeSms {
  const sent: { phone: string; code: string }[] = [];
  return {
    name: FAKE_SMS,
    sent,
    sendCode(phone, code) {
      sent.push({ phone, code });
      return Promise.resolve();
    },
    lastCodeFor: (phone) => sent.filter((message) => message.phone === phone).at(-1)?.code,
  };
}

export interface HttpSmsOptions {
  readonly endpoint: string;
  readonly apiKey: string;
  readonly providerName?: string;
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
}

/**
 * Pluggable HTTP SMS gateway adapter (Alibaba Cloud, Tencent Cloud, Twilio
 * proxy, etc.). Never logs or includes phone numbers or OTP codes in errors.
 */
export function createHttpSmsProvider(options: HttpSmsOptions): SmsProvider {
  const endpoint = options.endpoint.trim();
  if (endpoint === "") throw new Error("sms endpoint is required");
  if (options.apiKey.trim() === "") throw new Error("sms apiKey is required");
  const timeoutMs = options.timeoutMs ?? 5_000;
  const fetchImpl = options.fetchImpl ?? fetch;
  const name = options.providerName ?? "http-sms";
  if (name === FAKE_SMS) throw new Error(`providerName must not be "${FAKE_SMS}"`);

  return {
    name,
    async sendCode(phoneE164, code) {
      const response = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          authorization: `Bearer ${options.apiKey}`,
        },
        body: JSON.stringify({ to: phoneE164, code, template: "sign_in" }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        throw new Error(`sms gateway refused delivery (status ${String(response.status)})`);
      }
    },
  };
}
