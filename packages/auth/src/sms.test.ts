import { describe, expect, it, vi } from "vitest";

import { FAKE_SMS, createFakeSms, createHttpSmsProvider } from "./sms.js";

describe("createFakeSms", () => {
  it("records codes in memory per phone", async () => {
    const sms = createFakeSms();
    expect(sms.name).toBe(FAKE_SMS);
    await sms.sendCode("+8613800000000", "123456");
    await sms.sendCode("+8613800000000", "654321");
    expect(sms.lastCodeFor("+8613800000000")).toBe("654321");
  });
});

describe("createHttpSmsProvider", () => {
  it("posts the OTP payload with bearer authorization and timeout signal", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 202 }));
    const sms = createHttpSmsProvider({
      endpoint: "https://sms.example.test/v1/send",
      apiKey: "secret-key",
      providerName: "aliyun-sms",
      timeoutMs: 3000,
      fetchImpl: fetchMock,
    });
    expect(sms.name).toBe("aliyun-sms");
    await sms.sendCode("+8613800000000", "482910");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("https://sms.example.test/v1/send");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toMatchObject({
      "content-type": "application/json",
      authorization: "Bearer secret-key",
    });
    expect(init?.body).toBe(
      JSON.stringify({ to: "+8613800000000", code: "482910", template: "sign_in" }),
    );
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("throws without leaking phone number or OTP on gateway failure", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response("err", { status: 502 }));
    const sms = createHttpSmsProvider({
      endpoint: "https://sms.example.test/v1/send",
      apiKey: "secret-key",
      fetchImpl: fetchMock,
    });
    await expect(sms.sendCode("+8613812345678", "998877")).rejects.toThrow("status 502");
    try {
      await sms.sendCode("+8613812345678", "998877");
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      expect(msg).not.toContain("13812345678");
      expect(msg).not.toContain("998877");
    }
  });

  it("propagates timeout or network rejections cleanly", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new DOMException("The operation timed out.", "TimeoutError"));
    const sms = createHttpSmsProvider({
      endpoint: "https://sms.example.test/v1/send",
      apiKey: "secret-key",
      fetchImpl: fetchMock,
    });
    await expect(sms.sendCode("+8613800000000", "112233")).rejects.toThrow("timed out");
  });
});
