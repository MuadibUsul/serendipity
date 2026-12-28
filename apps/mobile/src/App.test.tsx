// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AccessibilityInfo, BackHandler, Platform } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HttpApiError } from "./api/http";
import { createMockApi } from "./api/mock";
import type { DateStageView } from "./api/types";
import { App } from "./App";
import {
  AI_PAGE,
  COMMON,
  DATES_PAGE,
  LIVING_CARD,
  ME_PAGE,
  PRIMER,
  RELATIONSHIPS_PAGE,
  SIGN_IN,
} from "./copy";
import { createFakeDeepLinks } from "./platform/deep-link";
import { createFakePermissions } from "./platform/notifications";
import { createMemorySessionStorage } from "./platform/session-storage";
import { describeDateStage } from "./screens/DatesScreen";
import { reportStatusLabel } from "./screens/MeSheets";
import { RESEND_AFTER_S, SignInScreen, maskPhone } from "./screens/SignInScreen";
import { METRICS, NOW, PHONE, renderApp, signIn } from "./test-support";
import { ThemeProvider } from "./ui/theme";

afterEach(cleanup);

function renderDormantPhoneSignIn(api = createMockApi(), onSignedIn = vi.fn()) {
  return render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ThemeProvider scheme="light">
        <SignInScreen api={api} onSignedIn={onSignedIn} allowPhoneSignIn />
      </ThemeProvider>
    </SafeAreaProvider>,
  );
}

const switchToPhoneMode = async () => {
  const otherBtn = screen.queryByRole("button", { name: SIGN_IN.otherWays });
  if (otherBtn !== null) {
    fireEvent.click(otherBtn);
  }
  const btn = screen.queryByRole("button", { name: SIGN_IN.usePhoneSignIn });
  if (btn !== null) {
    fireEvent.click(btn);
  }
  await screen.findByRole("textbox", { name: SIGN_IN.phoneLabel });
};

const type = (label: string, value: string) => {
  fireEvent.change(screen.getByRole("textbox", { name: label }), { target: { value } });
};
const press = (name: string) => {
  fireEvent.click(screen.getByRole("button", { name }));
};

const heading = () => screen.getAllByRole("heading")[0]?.textContent;

const openAccount = async () => {
  fireEvent.click(await screen.findByRole("button", { name: LIVING_CARD.accountButton }));
  await screen.findByRole("heading", { name: LIVING_CARD.settingsTitle });
};

describe("1-Line AI Direct Connect & North America +1 Default Phone Sign-In", () => {
  it("starts on the pure typographic Stage 1 screen ('Let your AI introduce you.' / 'It already knows you.') with phone login hidden by default, Silicon Valley first, and zero 3D orbs", async () => {
    renderApp();
    expect(heading()).toBe(SIGN_IN.title);
    expect(screen.getByText(SIGN_IN.subtitle)).toBeTruthy();
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByRole("button", { name: AI_PAGE.startVoice })).toBeNull();
    expect(screen.queryByRole("button", { name: SIGN_IN.usePhoneSignIn })).toBeNull();
    expect(AI_PAGE.cities[0].code).toBe("US_SV");
    expect(AI_PAGE.cities[1].code).toBe("US_SF");
    expect(SIGN_IN.pasteAiPlaceholder).toContain("US_SV");
    expect(await screen.findByText("K9M-4X2")).toBeTruthy();
    expect(screen.getByRole("button", { name: SIGN_IN.connectMyAi })).toBeTruthy();
    expect(screen.getByRole("button", { name: SIGN_IN.otherWays })).toBeTruthy();
    expect(document.body.querySelector("#welcome-pearl-big")).toBeNull();
    expect(document.body.textContent).not.toMatch(/[\u4e00-\u9fff]/);

    // Clicking Other ways to connect reveals ONLY passwordless AI options (Web paste + Claim code)
    fireEvent.click(screen.getByRole("button", { name: SIGN_IN.otherWays }));
    expect(await screen.findByRole("button", { name: SIGN_IN.pasteAiToggle })).toBeTruthy();
    expect(screen.getByRole("button", { name: SIGN_IN.claimToggle })).toBeTruthy();
    expect(screen.queryByRole("button", { name: SIGN_IN.usePhoneSignIn })).toBeNull();
  });

  it("auto-signs in and glides straight into the pure buttonless Stage 2 ('Your AI is ready.' / 'Go live your life. We'll take it from here.') when AI completes pairing", async () => {
    renderApp({ notifications: "granted" });
    await screen.findByText("K9M-4X2");
    fireEvent.click(screen.getByRole("button", { name: SIGN_IN.connectMyAi }));
    expect(await screen.findByText(SIGN_IN.agentCommandCopied)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: SIGN_IN.otherWays }));
    fireEvent.click(await screen.findByRole("button", { name: SIGN_IN.simulateAgentDone }));
    expect(await screen.findByText(LIVING_CARD.seekingHeadline)).toBeTruthy();
    expect(screen.getByText(LIVING_CARD.seekingSubtitle)).toBeTruthy();
    // Stage 2 canvas has zero primary/secondary buttons — only the top-right Account trigger
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.getByRole("button", { name: LIVING_CARD.accountButton })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/[\u4e00-\u9fff]/);
  });

  it("claims a 6-char AI registration code via Other ways to connect directly into Stage 2 and rejects an invalid claim code", async () => {
    renderApp({ notifications: "granted" });
    fireEvent.click(await screen.findByRole("button", { name: SIGN_IN.otherWays }));
    fireEvent.click(await screen.findByRole("button", { name: SIGN_IN.claimToggle }));
    const claimField = await screen.findByRole("textbox", { name: SIGN_IN.claimLabel });

    fireEvent.change(claimField, { target: { value: "WRONG1" } });
    fireEvent.click(screen.getByRole("button", { name: SIGN_IN.claimSubmit }));
    expect(await screen.findByText(SIGN_IN.problems.invalid_code)).toBeTruthy();

    fireEvent.change(claimField, { target: { value: "k9m-4x2" } });
    fireEvent.click(screen.getByRole("button", { name: SIGN_IN.claimSubmit }));
    expect(await screen.findByText(LIVING_CARD.seekingHeadline)).toBeTruthy();
  });

  it("supports first-class ChatGPT / Claude / Gemini Web JSON paste onboarding directly into Stage 2", async () => {
    renderApp({ notifications: "granted" });
    fireEvent.click(await screen.findByRole("button", { name: SIGN_IN.otherWays }));
    fireEvent.click(await screen.findByRole("button", { name: SIGN_IN.pasteAiToggle }));
    fireEvent.click(await screen.findByRole("button", { name: SIGN_IN.copyAiPrompt }));
    expect(await screen.findByText(SIGN_IN.aiPromptCopied)).toBeTruthy();

    const pasteField = await screen.findByRole("textbox", { name: SIGN_IN.pasteAiLabel });
    fireEvent.change(pasteField, {
      target: {
        value: JSON.stringify({
          city: "US_SV",
          gender: "woman",
          seeking: ["man"],
          goal: "long_term",
        }),
      },
    });
    fireEvent.click(screen.getByRole("button", { name: SIGN_IN.pasteAiSubmit }));
    expect(await screen.findByText(LIVING_CARD.seekingHeadline)).toBeTruthy();
  });

  it("defaults to +1 US / CA phone entry, masking, and OTP sign-in when allowPhoneSignIn is enabled, while supporting +86 secondary toggle", async () => {
    const api = createMockApi();
    const onSignedIn = vi.fn();
    const requestCodeSpy = vi.spyOn(api, "requestCode");
    const signInSpy = vi.spyOn(api, "signIn");
    renderDormantPhoneSignIn(api, onSignedIn);
    await switchToPhoneMode();

    // +1 US / CA is selected by default!
    expect(
      screen.getByRole("button", { name: SIGN_IN.phoneRegions.NA }).getAttribute("aria-pressed"),
    ).toBe("true");

    type(SIGN_IN.phoneLabel, "(415) 555-2671");
    press(SIGN_IN.sendCode);

    const codeField = await screen.findByRole("textbox", { name: SIGN_IN.codeLabel });
    expect(requestCodeSpy).toHaveBeenCalledWith("+14155552671");
    expect(screen.getByText(SIGN_IN.sentTo("+1 (415) ***-2671"))).toBeTruthy();

    fireEvent.change(codeField, { target: { value: "000000" } });
    await waitFor(() => {
      expect(onSignedIn).toHaveBeenCalled();
    });
    expect(signInSpy).toHaveBeenCalledWith("+14155552671", "000000");
  });

  it("also accepts +86 numbers when toggled to secondary China region (allowPhoneSignIn)", async () => {
    const api = createMockApi();
    const requestCodeSpy = vi.spyOn(api, "requestCode");
    renderDormantPhoneSignIn(api);
    await switchToPhoneMode();

    press(SIGN_IN.phoneRegions.CN);
    type(SIGN_IN.phoneLabel, "13800000000");
    press(SIGN_IN.sendCode);
    await screen.findByRole("textbox", { name: SIGN_IN.codeLabel });
    expect(requestCodeSpy).toHaveBeenCalledWith("13800000000");
  });

  it("refuses a malformed phone number and says why (allowPhoneSignIn)", async () => {
    renderDormantPhoneSignIn();
    await switchToPhoneMode();
    type(SIGN_IN.phoneLabel, "12345");
    press(SIGN_IN.sendCode);
    expect(await screen.findByText(SIGN_IN.problems.invalid_phone)).toBeTruthy();
  });

  it("refuses a wrong code and stays on the sign-in screen (allowPhoneSignIn)", async () => {
    renderDormantPhoneSignIn();
    await signIn("123456");
    expect(await screen.findByText(SIGN_IN.problems.invalid_code)).toBeTruthy();
    expect(heading()).toBe(SIGN_IN.title);
  });

  it("reports a failing backend instead of hanging (allowPhoneSignIn)", async () => {
    const api = createMockApi();
    vi.spyOn(api, "signIn").mockRejectedValue(new Error("offline"));
    renderDormantPhoneSignIn(api);
    await signIn("000000");
    expect(await screen.findByText(SIGN_IN.problems.unavailable)).toBeTruthy();
  });
});

describe("dormant phone sign-in steps", () => {
  it("asks for the code only once it has been sent, to a masked +1 number", async () => {
    renderDormantPhoneSignIn();
    await switchToPhoneMode();
    expect(screen.queryByRole("textbox", { name: SIGN_IN.codeLabel })).toBeNull();
    type(SIGN_IN.phoneLabel, PHONE);
    press(SIGN_IN.sendCode);
    await screen.findByRole("textbox", { name: SIGN_IN.codeLabel });
    expect(screen.getByText(SIGN_IN.sentTo("+1 (415) ***-2671"))).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: SIGN_IN.phoneLabel })).toBeNull();
    expect(screen.getByText(SIGN_IN.resendIn(RESEND_AFTER_S))).toBeTruthy();
    expect(screen.queryByRole("button", { name: SIGN_IN.resend })).toBeNull();
  });

  it("offers a new code only after the wait", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderDormantPhoneSignIn();
      await switchToPhoneMode();
      type(SIGN_IN.phoneLabel, PHONE);
      press(SIGN_IN.sendCode);
      await screen.findByRole("textbox", { name: SIGN_IN.codeLabel });
      for (let second = 0; second < RESEND_AFTER_S; second += 1) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(1000);
        });
      }
      expect(screen.getByRole("button", { name: SIGN_IN.resend })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("takes a pasted code with spaces or dashes as its six digits", async () => {
    renderDormantPhoneSignIn();
    await switchToPhoneMode();
    type(SIGN_IN.phoneLabel, PHONE);
    press(SIGN_IN.sendCode);
    const field = await screen.findByRole<HTMLInputElement>("textbox", { name: SIGN_IN.codeLabel });
    fireEvent.change(field, { target: { value: "12 34-5678" } });
    expect(field.value).toBe("123456");
  });

  it("clears a wrong code and says why, ready for the next try", async () => {
    renderDormantPhoneSignIn();
    await signIn("123456");
    expect(await screen.findByText(SIGN_IN.problems.invalid_code)).toBeTruthy();
    const field = screen.getByRole<HTMLInputElement>("textbox", { name: SIGN_IN.codeLabel });
    expect(field.value).toBe("");
    fireEvent.change(field, { target: { value: "1" } });
    expect(screen.queryByText(SIGN_IN.problems.invalid_code)).toBeNull();
  });

  it("checks the code only once all six digits are in", async () => {
    const api = createMockApi();
    const onSignedIn = vi.fn();
    const signInCall = vi.spyOn(api, "signIn");
    renderDormantPhoneSignIn(api, onSignedIn);
    await switchToPhoneMode();
    type(SIGN_IN.phoneLabel, PHONE);
    press(SIGN_IN.sendCode);
    const field = await screen.findByRole("textbox", { name: SIGN_IN.codeLabel });
    fireEvent.change(field, { target: { value: "00000" } });
    expect(signInCall).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: "000000" } });
    await waitFor(() => {
      expect(onSignedIn).toHaveBeenCalledTimes(1);
    });
    expect(signInCall).toHaveBeenCalledTimes(1);
  });

  it("goes back to change the number", async () => {
    renderDormantPhoneSignIn();
    await switchToPhoneMode();
    type(SIGN_IN.phoneLabel, PHONE);
    press(SIGN_IN.sendCode);
    await screen.findByRole("textbox", { name: SIGN_IN.codeLabel });
    press(SIGN_IN.changePhoneSpoken);
    expect(await screen.findByRole("textbox", { name: SIGN_IN.phoneLabel })).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: SIGN_IN.codeLabel })).toBeNull();
  });

  it.each([
    ["+14155552671", "+1 (415) ***-2671"],
    ["13800000000", "138****0000"],
    ["123", "123"],
  ])("masks %s as %s", (phone, masked) => {
    expect(maskPhone(phone)).toBe(masked);
  });
});

describe("notification permission", () => {
  it("explains notifications once, then asks the system when the person allows", async () => {
    const notifications = createFakePermissions("undetermined", "granted");
    renderApp({ notifications });
    await signIn();
    await screen.findByText(PRIMER.title);
    expect(notifications.requests()).toBe(0);
    press(PRIMER.allow);
    await screen.findByText(LIVING_CARD.seekingHeadline);
    expect(notifications.requests()).toBe(1);
    await openAccount();
    expect(await screen.findByText(ME_PAGE.notificationStatus.granted)).toBeTruthy();
  });

  it("lets the person decide later without showing the system prompt, and turn them on in Account", async () => {
    const notifications = createFakePermissions("undetermined");
    renderApp({ notifications });
    await signIn();
    await screen.findByText(PRIMER.title);
    press(PRIMER.later);
    await screen.findByText(LIVING_CARD.seekingHeadline);
    expect(notifications.requests()).toBe(0);
    await openAccount();
    press(ME_PAGE.enableNotifications);
    expect(await screen.findByText(ME_PAGE.notificationStatus.granted)).toBeTruthy();
    expect(notifications.requests()).toBe(1);
  });

  it("carries on when the person refuses", async () => {
    renderApp({ notifications: "undetermined", answer: "denied" });
    await signIn();
    await screen.findByText(PRIMER.title);
    press(PRIMER.allow);
    await screen.findByText(LIVING_CARD.seekingHeadline);
    await openAccount();
    expect(await screen.findByText(ME_PAGE.notificationStatus.denied)).toBeTruthy();
    expect(screen.getByRole("button", { name: ME_PAGE.openSettings })).toBeTruthy();
  });

  it.each(["granted", "denied", "unavailable"] as const)(
    "skips the explainer when the permission is already %s",
    async (status) => {
      renderApp({ notifications: status });
      await signIn();
      await screen.findByText(LIVING_CARD.seekingHeadline);
      expect(screen.queryByText(PRIMER.title)).toBeNull();
    },
  );
});

describe("Silicon Valley Asymmetric Spy-Craft Call-and-Response Date Card", () => {
  it("renders both 'ask' ('You ask' / 'Listen for') and 'reply' ('Listen for' / 'You reply') Spy-Craft roles at Kepler's Books & Literary Café without extra opener clutter", async () => {
    renderApp({
      mock: { state: "booked", verification: "verified", meetingRole: "ask" },
      notifications: "granted",
    });
    await signIn();
    await screen.findByText("Kepler's Books & Literary Café");
    expect(screen.queryByRole("tablist")).toBeNull();

    expect(screen.getByText("Sat, Nov 21 · 3:00 PM")).toBeTruthy();
    expect(screen.getByText("Menlo Park · 1010 El Camino Real")).toBeTruthy();
    expect(await screen.findByText("You ask")).toBeTruthy();
    expect(screen.getByText("“Excuse me—is this table forty-two?”")).toBeTruthy();
    expect(screen.getByText("Listen for")).toBeTruthy();
    expect(screen.getByText("“Always. Don't panic.”")).toBeTruthy();
    expect(screen.getByText("Nod to Hitchhiker's Guide")).toBeTruthy();
    expect(screen.getByText(/Linger near the front shelves/)).toBeTruthy();
    // Extra opener is intentionally omitted when spy-craft call & reply are shown
    expect(screen.queryByText(/picked up for its cover/)).toBeNull();
    expect(screen.queryByRole("button", { name: LIVING_CARD.acceptCta })).toBeNull();
    expect(screen.queryByRole("button", { name: LIVING_CARD.skipCta })).toBeNull();
    expect(document.body.textContent).not.toMatch(/[\u4e00-\u9fff]/);

    cleanup();
    renderApp({
      mock: { state: "booked", verification: "verified", meetingRole: "reply" },
      notifications: "granted",
    });
    await signIn();
    await screen.findByText("Kepler's Books & Literary Café");
    expect(await screen.findByText("You reply")).toBeTruthy();
    expect(screen.getByText("Listen for")).toBeTruthy();
    expect(screen.getByText("Nod to Hitchhiker's Guide")).toBeTruthy();
    expect(screen.getByText(/claim a quiet table/)).toBeTruthy();
    expect(screen.queryByText(/picked up for its cover/)).toBeNull();
  });

  it("allows cancellation from the drawer without an accept or decline step", async () => {
    const api = createMockApi({ state: "booked", verification: "verified" });
    const cancel = vi.spyOn(api, "cancelDate");
    renderApp({ api, notifications: "granted" });
    await signIn();
    await screen.findByRole("button", { name: LIVING_CARD.arrivedCheckinCta });
    fireEvent.click(screen.getByRole("button", { name: LIVING_CARD.accountButton }));
    fireEvent.click(await screen.findByRole("button", { name: DATES_PAGE.cancelDate }));
    await screen.findByText(LIVING_CARD.seekingHeadline);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/table forty-two/)).toBeNull();
  });

  it.each([
    [2, "In 2 days"],
    [1, "Tomorrow"],
    [0, "Today"],
    [-1, "Ended"],
  ])("words %i days as %j", (days, text) => {
    expect(DATES_PAGE.countdown(days)).toBe(text);
  });
});

describe("One Card shell resilience & Account drawer", () => {
  it("shows a retry when the home data cannot be loaded", async () => {
    const api = createMockApi();
    const home = vi.spyOn(api, "home").mockRejectedValueOnce(new Error("offline"));
    renderApp({ api, notifications: "granted" });
    await signIn();
    fireEvent.click(await screen.findByRole("button", { name: COMMON.retry }));
    await screen.findByText(LIVING_CARD.seekingHeadline);
    expect(home).toHaveBeenCalledTimes(2);
  });

  it("shows loading again while a retry is on its way", async () => {
    const api = createMockApi();
    let answer: (home: Awaited<ReturnType<typeof api.home>>) => void = () => undefined;
    const real = await api.home({ userId: "mock-0000" });
    vi.spyOn(api, "home")
      .mockRejectedValueOnce(new Error("offline"))
      .mockReturnValueOnce(
        new Promise((resolve) => {
          answer = resolve;
        }),
      );
    renderApp({ api, notifications: "granted" });
    await signIn();
    fireEvent.click(await screen.findByRole("button", { name: COMMON.retry }));
    expect(await screen.findByText(COMMON.loading)).toBeTruthy();
    expect(screen.queryByText(COMMON.loadFailed)).toBeNull();
    await act(async () => {
      answer(real);
      await Promise.resolve();
    });
    expect(await screen.findByText(LIVING_CARD.bootstrapHeadline)).toBeTruthy();
  });

  it("shows the page's shape while it loads, marked busy", async () => {
    const api = createMockApi({ latencyMs: 50 });
    renderApp({ api, notifications: "granted" });
    await signIn();
    await screen.findByText(COMMON.loading);
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
    await screen.findByText(LIVING_CARD.seekingHeadline);
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it("pauses matching, toggles privacy consent & dark theme, and signs out from the ••• Account drawer", async () => {
    renderApp({ notifications: "granted" });
    await signIn();
    await screen.findByText(LIVING_CARD.seekingHeadline);
    await openAccount();

    const toggle = screen.getByRole("switch", { name: ME_PAGE.pauseMatching });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    await act(async () => {
      fireEvent.click(toggle);
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(
        screen.getByRole("switch", { name: ME_PAGE.pauseMatching }).getAttribute("aria-checked"),
      ).toBe("true");
    });

    fireEvent.click(screen.getByRole("button", { name: ME_PAGE.themeModes.dark }));
    expect(
      screen.getByRole("button", { name: ME_PAGE.themeModes.dark }).getAttribute("aria-pressed"),
    ).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${ME_PAGE.privacy}`) }));
    const dietaryToggle = await screen.findByRole("switch", {
      name: "Filter incompatible venues using dietary needs",
    });
    expect(screen.queryByRole("switch", { name: /voice/i })).toBeNull();
    expect(dietaryToggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(dietaryToggle);
    await waitFor(() => {
      expect(
        screen
          .getByRole("switch", {
            name: "Filter incompatible venues using dietary needs",
          })
          .getAttribute("aria-checked"),
      ).toBe("true");
    });

    fireEvent.click(screen.getByRole("button", { name: COMMON.close }));
    await screen.findByRole("heading", { name: LIVING_CARD.settingsTitle });
    press(ME_PAGE.signOut);
    expect(await screen.findByRole("button", { name: SIGN_IN.copyAgentCommand })).toBeTruthy();
  });
});

describe("Bootstrap AI Connect & End-to-End Editorial USD Date Journey", () => {
  it("auto-activates from restored Stage 1 Bootstrap into pure Stage 2 Seeking, and previews Stage 3 Spy-Craft Date Card from Account", async () => {
    renderApp({
      notifications: "granted",
      sessionStorage: createMemorySessionStorage({ userId: "u-bootstrap" }),
    });
    await screen.findByRole("button", { name: LIVING_CARD.accountButton });
    await screen.findByText(LIVING_CARD.bootstrapHeadline);
    expect(screen.getByText(LIVING_CARD.bootstrapSubtitle)).toBeTruthy();
    expect(screen.queryByRole("button", { name: AI_PAGE.startVoice })).toBeNull();

    fireEvent.click(await screen.findByRole("button", { name: LIVING_CARD.bootstrapCopyCommand }));
    expect(await screen.findByText(LIVING_CARD.bootstrapCommandCopied)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: SIGN_IN.otherWays }));
    fireEvent.click(await screen.findByRole("button", { name: SIGN_IN.simulateAgentDone }));
    expect(await screen.findByText(LIVING_CARD.seekingHeadline)).toBeTruthy();
    expect(screen.getByText(LIVING_CARD.seekingSubtitle)).toBeTruthy();
    expect(screen.getAllByRole("button")).toHaveLength(1);

    // Sandbox date preview lives inside ••• Account so Stage 2 stays 100% buttonless
    await openAccount();
    fireEvent.click(
      await screen.findByRole("button", { name: new RegExp(`^${LIVING_CARD.previewDateAction}`) }),
    );
    expect(await screen.findByText("Kepler's Books & Literary Café")).toBeTruthy();
    expect(await screen.findByText("“Excuse me—is this table forty-two?”")).toBeTruthy();
  });

  it("goes directly from the Spy-Craft call-and-response to private check-in, feedback and contact swap", async () => {
    const api = createMockApi({ state: "booked", verification: "verified" });
    const feedbackSpy = vi.spyOn(api, "submitFeedback");
    renderApp({ api, notifications: "granted" });
    await signIn();
    await screen.findByText("Kepler's Books & Literary Café");

    expect(await screen.findByText("“Excuse me—is this table forty-two?”")).toBeTruthy();
    expect(screen.queryByText(/520 ?131/)).toBeNull();
    expect(screen.queryByText(/Reserve my spot/)).toBeNull();

    // 3. Check in at venue -> transitions directly to post-date reflection card
    fireEvent.click(await screen.findByRole("button", { name: LIVING_CARD.arrivedCheckinCta }));
    expect(await screen.findByText("520131")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: DATES_PAGE.checkinConfirm }));
    await screen.findByText(LIVING_CARD.postDateQuestion);

    // 4. Optional micro-reflection chips + 1-tap `See each other again`
    fireEvent.click(await screen.findByRole("button", { name: "Recharged" }));
    fireEvent.click(await screen.findByRole("checkbox", { name: DATES_PAGE.feedbackSparkLabel }));
    fireEvent.click(await screen.findByRole("button", { name: LIVING_CARD.wantToMeetAgainCta }));

    await waitFor(() => {
      expect(feedbackSpy).toHaveBeenCalledWith(
        expect.anything(),
        "date-demo-1",
        expect.objectContaining({
          feltSafe: true,
          comfort: 5,
          wantsToContinue: true,
          decision: "yes",
          energyAfter: "energized",
          feltUnexpectedSpark: true,
        }),
      );
    });

    // 5. Mutual match reveals Contact Card Swap right in place!
    await screen.findByText("Claire");
    expect(
      screen.getByRole("button", { name: new RegExp(LIVING_CARD.connectionSwapCta) }),
    ).toBeTruthy();
  });

  it("supports direct double-blind Phone/Instagram contact swap, notes, and daily card flip from the Mutual Connection Card", async () => {
    renderApp({ mock: { state: "in_relationship" }, notifications: "granted" });
    await signIn();
    await screen.findByText("Maya");

    fireEvent.click(
      await screen.findByRole("button", { name: new RegExp(LIVING_CARD.connectionSwapCta) }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Instagram" }));
    const contactInput = await screen.findByRole("textbox", {
      name: RELATIONSHIPS_PAGE.contactValueLabel,
    });
    fireEvent.change(contactInput, { target: { value: "@serendip_nyc" } });
    fireEvent.click(screen.getByRole("button", { name: RELATIONSHIPS_PAGE.offerContact }));
    await screen.findByText(RELATIONSHIPS_PAGE.contactSwapped);
    await screen.findByText("Instagram: @maya_nyc");

    fireEvent.click(screen.getByRole("button", { name: RELATIONSHIPS_PAGE.tabChat }));
    const msgField = await screen.findByRole("textbox", { name: RELATIONSHIPS_PAGE.messageLabel });
    fireEvent.change(msgField, { target: { value: "Want to revisit that SoHo bookshop?" } });
    fireEvent.click(screen.getByRole("button", { name: RELATIONSHIPS_PAGE.send }));
    await screen.findByText("Want to revisit that SoHo bookshop?");

    fireEvent.click(screen.getByRole("button", { name: RELATIONSHIPS_PAGE.tabCards }));
    const flipCards = await screen.findAllByRole("button", { name: /Flip a / });
    if (flipCards[0] !== undefined) fireEvent.click(flipCards[0]);
    await screen.findByText(RELATIONSHIPS_PAGE.cardsSeenTitle);
  });

  it("keeps check-in pass available in CHECKIN_PARTIAL and refuses missing check-in codes", async () => {
    const api = createMockApi({ state: "booked" });
    vi.spyOn(api, "getDateStage").mockResolvedValue({
      dateId: "date-demo-1",
      invitationStatus: "confirmed",
      answerBy: null,
      dateState: "CHECKIN_PARTIAL",
      paidBookingEnabled: true,
      orderState: "PAID",
      myCheckedIn: false,
      bothCheckedIn: false,
      revealed: false,
      checkinCode: null,
    });

    renderApp({ api, notifications: "granted" });
    await signIn();
    const passBtn = await screen.findByRole("button", { name: LIVING_CARD.arrivedCheckinCta });

    fireEvent.click(passBtn);
    const confirmBtn = await screen.findByRole("button", { name: DATES_PAGE.checkinConfirm });
    expect(confirmBtn.getAttribute("aria-disabled")).toBe("true");
    expect(screen.queryByText("520 131")).toBeNull();
  });

  it("returns cleanly to sign-in when persistent session is invalidated on 401", async () => {
    const sessionStorage = createMemorySessionStorage({
      userId: "u-restored",
      tokens: { accessToken: "sa_1", refreshToken: "sr_1" },
    });
    render(
      <App
        api={createMockApi({ state: "matching" })}
        notifications={createFakePermissions("granted")}
        scheme="light"
        safeAreaMetrics={METRICS}
        now={() => NOW}
        sessionStorage={sessionStorage}
      />,
    );
    await screen.findByText(LIVING_CARD.seekingHeadline);

    await act(async () => {
      sessionStorage.save(null);
      await Promise.resolve();
    });

    expect(await screen.findByRole("button", { name: SIGN_IN.copyAgentCommand })).toBeTruthy();
  });
});

describe("Deep links, offline banner, Android BackHandler & Safety coverage", () => {
  it("routes serendip://dates to the One Card, serendip://relationships to Connection drawer, and serendip://me to Account", async () => {
    const deepLinks = createFakeDeepLinks("serendip://dates");
    const notifications = createFakePermissions("undetermined", "granted");
    render(
      <App
        api={createMockApi({ state: "in_relationship", verification: "verified" })}
        notifications={notifications}
        deepLinks={deepLinks}
        scheme="light"
        safeAreaMetrics={METRICS}
        now={() => NOW}
      />,
    );

    await signIn();
    await screen.findByText(PRIMER.title);
    press(PRIMER.allow);
    await screen.findByText("Maya");

    act(() => {
      notifications.simulateTap("serendip://relationships");
    });
    expect(await screen.findByRole("heading", { name: "Maya" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: COMMON.close }));

    act(() => {
      deepLinks.open("https://meetserendip.com/me");
    });
    expect(await screen.findByRole("heading", { name: LIVING_CARD.settingsTitle })).toBeTruthy();
  });

  it("keeps last-loaded One Card intact with an offline retry banner on refresh failure, and clears immediately on 401", async () => {
    const api = createMockApi({ state: "matching", verification: "verified" });
    const homeSpy = vi.spyOn(api, "home");

    render(
      <App
        api={api}
        notifications={createFakePermissions("granted")}
        scheme="light"
        safeAreaMetrics={METRICS}
        now={() => NOW}
      />,
    );

    await signIn();
    await screen.findByText(LIVING_CARD.seekingHeadline);

    homeSpy.mockRejectedValueOnce(new Error("network timeout"));
    await openAccount();
    fireEvent.click(
      await screen.findByRole("button", { name: new RegExp(`^${ME_PAGE.myProfile}`) }),
    );
    await screen.findByRole("heading", { name: AI_PAGE.profileTitle });
    fireEvent.click(await screen.findByRole("button", { name: COMMON.close }));
    fireEvent.click(await screen.findByRole("button", { name: COMMON.close }));

    expect(await screen.findByText(COMMON.offlineBanner)).toBeTruthy();
    expect(screen.getByText(LIVING_CARD.seekingHeadline)).toBeTruthy();

    fireEvent.click(await screen.findByRole("button", { name: COMMON.retry }));
    await waitFor(() => {
      expect(screen.queryByText(COMMON.offlineBanner)).toBeNull();
    });

    homeSpy.mockRejectedValueOnce(
      new HttpApiError(401, "unauthenticated", "Session expired", null),
    );
    await openAccount();
    fireEvent.click(
      await screen.findByRole("button", { name: new RegExp(`^${ME_PAGE.myProfile}`) }),
    );
    await screen.findByRole("heading", { name: AI_PAGE.profileTitle });
    fireEvent.click(await screen.findByRole("button", { name: COMMON.close }));
    fireEvent.click(await screen.findByRole("button", { name: COMMON.close }));

    expect(await screen.findByRole("button", { name: SIGN_IN.copyAgentCommand })).toBeTruthy();
    expect(screen.queryByText(LIVING_CARD.seekingHeadline)).toBeNull();
  });

  it("closes open modal drawers on Android hardware Back, and skips BackHandler on Web while backdrop & Escape dismiss", async () => {
    const originalOs = Platform.OS;
    const backHandlers: (() => boolean | null | undefined)[] = [];
    const backSpy = vi
      .spyOn(BackHandler, "addEventListener")
      .mockImplementation((_event, handler) => {
        const invoke = () => (handler as unknown as () => boolean | null | undefined)();
        backHandlers.push(invoke);
        return {
          remove: () => {
            const idx = backHandlers.indexOf(invoke);
            if (idx !== -1) backHandlers.splice(idx, 1);
          },
        };
      });

    try {
      Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
      renderApp({ mock: { state: "in_relationship" }, notifications: "granted" });
      await signIn();
      await screen.findByText("Maya");

      await openAccount();
      act(() => {
        expect(backHandlers.at(-1)?.()).toBe(true);
      });
      await waitFor(() => {
        expect(screen.queryByRole("heading", { name: LIVING_CARD.settingsTitle })).toBeNull();
      });

      Object.defineProperty(Platform, "OS", { value: "web", configurable: true });
      backSpy.mockClear();
      await openAccount();
      expect(backSpy).not.toHaveBeenCalled();

      fireEvent.click(screen.getByTestId("sheet-backdrop"));
      await waitFor(() => {
        expect(screen.queryByRole("heading", { name: LIVING_CARD.settingsTitle })).toBeNull();
      });

      await openAccount();
      fireEvent.keyDown(window, { key: "Escape" });
      await waitFor(() => {
        expect(screen.queryByRole("heading", { name: LIVING_CARD.settingsTitle })).toBeNull();
      });
    } finally {
      Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
      backSpy.mockRestore();
    }
  });

  it("degrades motion cleanly when AccessibilityInfo requests reduced motion", async () => {
    let listener: ((reduced: boolean) => void) | undefined;
    const isReduceSpy = vi
      .spyOn(AccessibilityInfo, "isReduceMotionEnabled")
      .mockResolvedValue(false);
    const addListenerSpy = vi
      .spyOn(AccessibilityInfo, "addEventListener")
      .mockImplementation((_type, handler) => {
        listener = (value: boolean) => {
          (handler as (event: boolean) => void)(value);
        };
        return { remove: () => undefined };
      });

    try {
      renderApp({ notifications: "granted" });
      await signIn();
      await screen.findByRole("button", { name: LIVING_CARD.accountButton });
      await screen.findByText(LIVING_CARD.seekingHeadline);

      act(() => {
        listener?.(true);
      });
      expect(await screen.findByRole("button", { name: LIVING_CARD.accountButton })).toBeTruthy();
    } finally {
      isReduceSpy.mockRestore();
      addListenerSpy.mockRestore();
    }
  });

  it("files a high-risk safety report from the ••• Account drawer and transitions date to SAFETY_HOLD", async () => {
    const api = createMockApi({ state: "booked", verification: "verified" });
    renderApp({ api, notifications: "granted" });
    await signIn();
    await screen.findByText("Kepler's Books & Literary Café");

    await openAccount();
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${DATES_PAGE.help}`) }));
    await screen.findByRole("heading", { name: DATES_PAGE.reportTitle });
    fireEvent.click(
      await screen.findByRole("button", { name: "Threatening or aggressive behavior" }),
    );
    fireEvent.click(await screen.findByRole("button", { name: DATES_PAGE.reportSubmit }));
    await screen.findByText(DATES_PAGE.reportDone);
    fireEvent.click(await screen.findByRole("button", { name: COMMON.confirm }));

    expect(await screen.findByText(DATES_PAGE.safetyHoldLabel)).toBeTruthy();

    await openAccount();
    fireEvent.click(
      await screen.findByRole("button", { name: new RegExp(`^${ME_PAGE.myReports}`) }),
    );
    await screen.findByRole("heading", { name: ME_PAGE.myReports });
    expect(await screen.findByText("Threatening or aggressive behavior")).toBeTruthy();
    expect(screen.getByText(/Received/)).toBeTruthy();
  });

  it("maps every DateState & ReportState and morphs into inline Post-Date card when POST_DATE_FEEDBACK", async () => {
    const baseStage: DateStageView = {
      dateId: "date-demo-1",
      invitationStatus: "confirmed",
      answerBy: null,
      endsAt: "2026-11-21T21:00:00Z",
      dateState: "POST_DATE_FEEDBACK",
      paidBookingEnabled: true,
      orderState: "PAID",
      refund: null,
      myCheckedIn: true,
      bothCheckedIn: true,
      revealed: true,
      checkinCode: "520131",
    };

    const allStates = [
      "DRAFT",
      "ELIGIBLE",
      "INVITED",
      "BOTH_ACCEPTED",
      "PAYMENT_PENDING",
      "BOTH_PAID",
      "VENUE_RESERVED",
      "CONFIRMED",
      "CHECKIN_PARTIAL",
      "BOTH_CHECKED_IN",
      "REVEALED",
      "POST_DATE_FEEDBACK",
      "COMPLETED",
      "ENDED",
      "EXPIRED",
      "CANCELLED_BEFORE_PAYMENT",
      "CANCELLED_REFUND_PENDING",
      "REFUND_SETTLED",
      "PARTIAL_REFUND",
      "VENUE_UNAVAILABLE",
      "NO_SHOW_UNDER_REVIEW",
      "DISPUTED",
      "SAFETY_HOLD",
      "CLOSED",
    ] as const;

    for (const dateState of allStates) {
      const view = describeDateStage({
        ...baseStage,
        dateState,
        refund:
          dateState === "REFUND_SETTLED" || dateState === "CANCELLED_REFUND_PENDING"
            ? {
                amountMinor: 1_800,
                state: dateState === "REFUND_SETTLED" ? "SETTLED" : "PENDING",
                settledAt: null,
              }
            : null,
      });
      expect(view.badge.length).toBeGreaterThan(0);
    }

    expect(reportStatusLabel("open")).toBe("Received");
    expect(reportStatusLabel("under_review")).toBe("Under review");
    expect(reportStatusLabel("actioned")).toBe("Resolved");
    expect(reportStatusLabel("handled")).toBe("Resolved");

    const api = createMockApi({ state: "booked" });
    vi.spyOn(api, "getDateStage").mockResolvedValue(baseStage);
    renderApp({ api, notifications: "granted" });
    await signIn();

    expect(await screen.findByText(LIVING_CARD.postDateQuestion)).toBeTruthy();
    expect(
      await screen.findByRole("button", { name: LIVING_CARD.wantToMeetAgainCta }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: LIVING_CARD.doNotContinueCta })).toBeTruthy();
  });

  it("renders Stage 2 schedulingMissing and matchingPaused subtitles cleanly while keeping notifications accessible in Account", async () => {
    const notifications = createFakePermissions("undetermined", "granted");
    renderApp({
      mock: { state: "matching", schedulingMissing: ["self.city_region", "self.availability"] },
      notifications,
    });
    await signIn();
    await screen.findByText(PRIMER.title);
    press(PRIMER.later);
    await screen.findByText(LIVING_CARD.seekingHeadline);
    expect(screen.getByText(LIVING_CARD.seekingSchedulingMissingSubtitle)).toBeTruthy();
    expect(screen.getAllByRole("button")).toHaveLength(1);

    await openAccount();
    press(ME_PAGE.enableNotifications);
    expect(await screen.findByText(ME_PAGE.notificationStatus.granted)).toBeTruthy();
    expect(notifications.requests()).toBe(1);

    const pauseSwitch = screen.getByRole("switch", { name: ME_PAGE.pauseMatching });
    fireEvent.click(pauseSwitch);
    await waitFor(() => {
      expect(pauseSwitch.getAttribute("aria-checked")).toBe("true");
    });
    fireEvent.click(screen.getByRole("button", { name: COMMON.close }));
    expect(await screen.findByText(LIVING_CARD.pausedSubtitle)).toBeTruthy();
  });

  it("renders Gallery Ivory pre-connect, shifts to curated personalAura after AI connect, previews Atmosphere in Account, and resets to Gallery Ivory on sign-out", async () => {
    renderApp({ notifications: "granted" });

    // 1. Pre-connect SignInScreen renders in warm neutral Gallery Ivory (#faf8f5 -> rgb(250, 248, 245))
    await screen.findByRole("button", { name: SIGN_IN.connectMyAi });
    const hasBg = (rgb: string) =>
      [...document.body.querySelectorAll<HTMLElement>("div")].some(
        (el) => el.style.backgroundColor === rgb,
      );
    expect(hasBg("rgb(250, 248, 245)")).toBe(true);
    expect(hasBg("rgb(255, 247, 248)")).toBe(false);

    // 2. Connect AI via Web AI JSON paste with an Alpine Sage aesthetic hint (#f1f7f4 -> rgb(241, 247, 244))
    fireEvent.click(screen.getByRole("button", { name: SIGN_IN.otherWays }));
    fireEvent.click(await screen.findByRole("button", { name: SIGN_IN.pasteAiToggle }));
    const pasteBox = await screen.findByRole("textbox", { name: SIGN_IN.pasteAiLabel });
    fireEvent.change(pasteBox, {
      target: {
        value: JSON.stringify({
          city: "US_NYC",
          goal: "long_term",
          aesthetic: "silvery eucalyptus sage",
        }),
      },
    });
    fireEvent.click(screen.getByRole("button", { name: SIGN_IN.pasteAiSubmit }));

    await screen.findByText(LIVING_CARD.seekingHeadline);
    await waitFor(() => {
      expect(hasBg("rgb(241, 247, 244)")).toBe(true);
    });

    // 3. Open ••• Account -> shows "AI Auto · Alpine Sage", tap cycles curated Atmosphere preview
    await openAccount();
    const atmoRow = await screen.findByRole("button", {
      name: new RegExp(`${ME_PAGE.atmosphereLabel}.*AI Auto · Alpine Sage`),
    });
    fireEvent.click(atmoRow);
    expect(
      await screen.findByRole("button", {
        name: new RegExp(`${ME_PAGE.atmosphereLabel}.*Coastal Mist`),
      }),
    ).toBeTruthy();

    // 4. Sign out -> resets immediately back to neutral Gallery Ivory
    press(ME_PAGE.signOut);
    await screen.findByRole("button", { name: SIGN_IN.connectMyAi });
    expect(hasBg("rgb(250, 248, 245)")).toBe(true);
  });
});
