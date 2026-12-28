// Rendering the app in tests (jsdom + react-native-web). Fictional data only.
import type { ColorScheme } from "@serendipity/ui";
import { configure, fireEvent, render, screen } from "@testing-library/react";
import type { Metrics } from "react-native-safe-area-context";

import { createMockApi } from "./api/mock";
import type { MockOptions } from "./api/mock";
import type { Api } from "./api/types";
import { App } from "./App";
import { SIGN_IN } from "./copy";
import { createFakePermissions } from "./platform/notifications";
import type { NotificationPermissions, NotificationStatus } from "./platform/notifications";

import { createMemorySessionStorage } from "./platform/session-storage";
import type { SessionStorage } from "./platform/session-storage";

export const PHONE = "(415) 555-2671";

// Under full-monorepo parallel execution (100+ suites), jsdom async microtasks
// and multi-step timers can exceed Testing Library's 1,000 ms default timeout.
configure({ asyncUtilTimeout: 4_000 });

/** A fixed "now" for tests: 2026-11-12 12:00 PST, nine days before the mock Silicon Valley date. */
export const NOW = new Date("2026-11-12T20:00:00Z");

export const METRICS: Metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

export { createMemorySessionStorage };

export function renderApp(
  options: {
    readonly api?: Api;
    readonly mock?: MockOptions;
    readonly notifications?: NotificationStatus | NotificationPermissions;
    readonly answer?: "granted" | "denied";
    readonly scheme?: ColorScheme;
    readonly now?: Date;
    readonly sessionStorage?: SessionStorage;
  } = {},
) {
  const notifications =
    typeof options.notifications === "object"
      ? options.notifications
      : createFakePermissions(options.notifications ?? "undetermined", options.answer);
  const api = options.api ?? createMockApi(options.mock);
  const result = render(
    <App
      api={api}
      notifications={notifications}
      scheme={options.scheme ?? "light"}
      safeAreaMetrics={METRICS}
      now={() => options.now ?? NOW}
      {...(options.sessionStorage === undefined ? {} : { sessionStorage: options.sessionStorage })}
    />,
  );
  return { ...result, api, notifications };
}

/**
 * Default passwordless AI onboarding sign-in: opens `Other ways to connect` and
 * triggers 1-click AI pairing (`Simulate AI connected`) — zero phone/SMS required.
 * When `allowPhoneSignIn` is explicitly enabled in dedicated phone-module tests,
 * passing an explicit `code` or `phone` exercises the dormant phone OTP flow.
 */
export async function signIn(code?: string, phone = PHONE) {
  const otherWays = screen.queryByRole("button", { name: SIGN_IN.otherWays });
  if (otherWays !== null) {
    fireEvent.click(otherWays);
  }
  const switchToPhone = screen.queryByRole("button", { name: SIGN_IN.usePhoneSignIn });
  if (switchToPhone !== null && code !== undefined) {
    fireEvent.click(switchToPhone);
    const phoneField = await screen.findByRole("textbox", { name: SIGN_IN.phoneLabel });
    fireEvent.change(phoneField, {
      target: { value: phone },
    });
    fireEvent.click(screen.getByRole("button", { name: SIGN_IN.sendCode }));
    const field = await screen.findByRole("textbox", { name: SIGN_IN.codeLabel });
    fireEvent.change(field, { target: { value: code } });
    return;
  }
  const claimBtn = screen.queryByRole("button", { name: SIGN_IN.claimToggle });
  const simulateBtn = screen.queryByRole("button", { name: SIGN_IN.simulateAgentDone });
  if (simulateBtn !== null) {
    fireEvent.click(simulateBtn);
    return;
  }
  if (claimBtn !== null) {
    fireEvent.click(claimBtn);
    const claimField = await screen.findByRole("textbox", { name: SIGN_IN.claimLabel });
    fireEvent.change(claimField, { target: { value: "K9M4X2" } });
    fireEvent.click(screen.getByRole("button", { name: SIGN_IN.claimSubmit }));
  }
}
