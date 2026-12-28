// @vitest-environment jsdom
/**
 * Accessibility verification across every stage and modal sheet of the locked
 * single-screen One Card shell, in both colour schemes: every control has a
 * name, every view has a heading, rendered text meets WCAG AA contrast against
 * its nearest opaque backdrop, and nothing fixes a height that would clip
 * dynamic type.
 */
import { AA_TEXT, COLOR_SCHEMES, CURATED_AURA_IDS, contrastRatio } from "@serendipity/ui";
import type { ColorScheme, CuratedAuraId } from "@serendipity/ui";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createMockApi } from "./api/mock";
import { HOME_STATES } from "./api/types";
import type { HomeState } from "./api/types";
import { COMMON, LIVING_CARD, PRIMER, SIGN_IN } from "./copy";
import type { NotificationStatus } from "./platform/notifications";
import { SignInScreen } from "./screens/SignInScreen";
import { METRICS, createMemorySessionStorage, renderApp, signIn } from "./test-support";
import { ThemeProvider } from "./ui/theme";

afterEach(cleanup);

const CONTROL_ROLES = ["button", "tab", "switch", "textbox", "checkbox", "link"] as const;

function rgbToHex(rgb: string): string | undefined {
  const match = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/.exec(rgb);
  if (match === null) return undefined;
  if (match[4] !== undefined && Number(match[4]) < 1) return undefined;
  return `#${[match[1], match[2], match[3]]
    .map((part) => Number(part).toString(16).padStart(2, "0"))
    .join("")}`;
}

/** The nearest opaque background behind an element. */
function backgroundOf(element: Element): string | undefined {
  for (let node: Element | null = element; node !== null; node = node.parentElement) {
    const hex = rgbToHex((node as HTMLElement).style.backgroundColor);
    if (hex !== undefined) return hex;
  }
  return undefined;
}

const isDisabled = (element: Element) => element.closest('[aria-disabled="true"]') !== null;

function assertAccessible(where: string) {
  for (const role of CONTROL_ROLES) {
    const all = screen.queryAllByRole(role);
    const named = screen.queryAllByRole(role, { name: /\S/ });
    expect(named.length, `${where}: every ${role} is named`).toBe(all.length);
  }
  expect(screen.queryAllByRole("heading").length, `${where}: a heading`).toBeGreaterThan(0);

  const texts = [...document.body.querySelectorAll<HTMLElement>("[dir=auto]")].filter(
    (node) => node.textContent.trim() !== "" && !isDisabled(node),
  );
  expect(texts.length, `${where}: some text`).toBeGreaterThan(0);
  for (const node of texts) {
    const fg = rgbToHex(node.style.color);
    const bg = backgroundOf(node);
    expect(fg, `${where}: "${node.textContent}" has a colour`).toBeDefined();
    expect(bg, `${where}: "${node.textContent}" has a background`).toBeDefined();
    if (fg !== undefined && bg !== undefined) {
      expect(
        contrastRatio(fg, bg),
        `${where}: "${node.textContent}" ${fg} on ${bg}`,
      ).toBeGreaterThanOrEqual(AA_TEXT);
    }
  }

  const root = document.body.firstElementChild;
  const holdsText = (node: Element) => node.textContent.trim() !== "";
  for (const node of [...(root?.querySelectorAll<HTMLElement>("*") ?? [])].filter(holdsText)) {
    expect(node.style.height, `${where}: fixed height on <${node.tagName}>`).toBe("");
    expect(node.style.maxHeight, `${where}: max height on <${node.tagName}>`).toBe("");
  }
}

const HEADING_OF: Readonly<Record<HomeState, RegExp | string>> = {
  new: LIVING_CARD.bootstrapHeadline,
  matching: LIVING_CARD.seekingHeadline,
  booked: "Kepler's Books & Literary Café",
  in_relationship: LIVING_CARD.connectionBadge,
};

async function reachLivingCard(
  scheme: ColorScheme,
  state: HomeState,
  notifications: NotificationStatus,
) {
  if (state === "new") {
    renderApp({
      scheme,
      mock: { state: "new", verification: "verified" },
      notifications,
      sessionStorage: createMemorySessionStorage({ userId: "mock-bootstrap" }),
    });
  } else {
    renderApp({ scheme, mock: { state, verification: "verified" }, notifications });
    await signIn();
  }
  await screen.findByRole("button", { name: LIVING_CARD.accountButton });
  await screen.findByText(HEADING_OF[state]);
}

describe.each(COLOR_SCHEMES)("%s scheme", (scheme) => {
  it("Stage 1 passwordless AI welcome, Other ways to connect (Web AI paste, claim code), with phone sign-in hidden by default", async () => {
    renderApp({ scheme });
    expect(screen.queryByRole("button", { name: SIGN_IN.usePhoneSignIn })).toBeNull();
    assertAccessible("sign-in-stage1-primary");

    fireEvent.click(screen.getByRole("button", { name: SIGN_IN.otherWays }));
    await screen.findByRole("button", { name: SIGN_IN.pasteAiToggle });
    expect(screen.queryByRole("button", { name: SIGN_IN.usePhoneSignIn })).toBeNull();
    assertAccessible("sign-in-other-ways");

    fireEvent.click(screen.getByRole("button", { name: SIGN_IN.pasteAiToggle }));
    await screen.findByRole("textbox", { name: SIGN_IN.pasteAiLabel });
    assertAccessible("sign-in-web-ai-paste");

    fireEvent.click(screen.getByRole("button", { name: SIGN_IN.backToPrimary }));
    fireEvent.click(await screen.findByRole("button", { name: SIGN_IN.otherWays }));
    fireEvent.click(await screen.findByRole("button", { name: SIGN_IN.claimToggle }));
    await screen.findByRole("textbox", { name: SIGN_IN.claimLabel });
    expect(screen.queryByRole("button", { name: SIGN_IN.usePhoneSignIn })).toBeNull();
    assertAccessible("sign-in-claim-code");
  });

  it("dormant phone sign-in module (when allowPhoneSignIn is true) meets WCAG AA", async () => {
    render(
      <SafeAreaProvider initialMetrics={METRICS}>
        <ThemeProvider scheme={scheme}>
          <SignInScreen api={createMockApi()} onSignedIn={() => undefined} allowPhoneSignIn />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: SIGN_IN.otherWays }));
    fireEvent.click(await screen.findByRole("button", { name: SIGN_IN.usePhoneSignIn }));
    const phoneInput = await screen.findByRole("textbox", { name: SIGN_IN.phoneLabel });
    assertAccessible("sign-in-phone-+1-default");

    fireEvent.change(phoneInput, { target: { value: "(415) 555-2671" } });
    fireEvent.click(screen.getByRole("button", { name: SIGN_IN.sendCode }));
    await screen.findByRole("textbox", { name: SIGN_IN.codeLabel });
    assertAccessible("sign-in code step");
  });

  it("notification explainer", async () => {
    renderApp({ scheme, notifications: "undetermined" });
    await signIn();
    await screen.findByText(PRIMER.title);
    assertAccessible("explainer");
  });

  it.each(HOME_STATES)("One Living Card stage %s and Account drawer", async (state) => {
    await reachLivingCard(scheme, state, "denied");
    expect(screen.queryByRole("tablist")).toBeNull();
    if (state === "matching") {
      // Stage 2 is a pure buttonless Personal Aura canvas (only the top-right Account trigger exists)
      expect(screen.getAllByRole("button")).toHaveLength(1);
    }
    assertAccessible(`living-card/${state}`);

    fireEvent.click(screen.getByRole("button", { name: LIVING_CARD.accountButton }));
    await screen.findByRole("heading", { name: LIVING_CARD.settingsTitle });
    assertAccessible(`living-card/${state}/account`);
  });

  it("Mutual connection contact-swap drawer accessibility", async () => {
    await reachLivingCard(scheme, "in_relationship", "granted");
    fireEvent.click(
      screen.getByRole("button", { name: new RegExp(LIVING_CARD.connectionSwapCta) }),
    );
    await screen.findByRole("heading", { name: /Maya/ });
    assertAccessible("connection-swap-drawer");
  });

  it("Spy-Craft Date Card (ask & reply roles) and inline Post-Date card accessibility", async () => {
    const apiAsk = createMockApi({ state: "booked", verification: "verified", meetingRole: "ask" });
    renderApp({ scheme, api: apiAsk, notifications: "granted" });
    await signIn();
    await screen.findByText(/table forty-two/);
    assertAccessible("confirmed-date-spy-ask");

    cleanup();
    const apiReply = createMockApi({
      state: "booked",
      verification: "verified",
      meetingRole: "reply",
    });
    renderApp({ scheme, api: apiReply, notifications: "granted" });
    await signIn();
    await screen.findByText("You reply");
    assertAccessible("confirmed-date-spy-reply");

    const apiFb = createMockApi({ state: "booked", verification: "verified" });
    await apiFb.simulateSandboxStep?.({ userId: "mock-0000" }, "advance_to_feedback");
    cleanup();
    renderApp({ scheme, api: apiFb, notifications: "granted" });
    await signIn();
    await screen.findByText(LIVING_CARD.postDateQuestion);
    assertAccessible("inline-post-date-card");
  });

  it("loading and failure states", async () => {
    const api = createMockApi();
    vi.spyOn(api, "home").mockRejectedValue(new Error("offline"));
    renderApp({ scheme, api, notifications: "granted" });
    await signIn();
    await screen.findByText(COMMON.loadFailed);
    assertAccessible("failed");
  });

  it.each(CURATED_AURA_IDS.map((id, idx) => [id, idx % 2 === 0 ? "ask" : "reply"] as const))(
    "curated aura %s (%s role) meets WCAG AA contrast on Spy-Craft Duo-Blend Date Card",
    async (auraId: CuratedAuraId, role: "ask" | "reply") => {
      const paired: CuratedAuraId = auraId === "warm_linen" ? "coastal_mist" : "warm_linen";
      renderApp({
        scheme,
        mock: {
          state: "booked",
          verification: "verified",
          personalAura: auraId,
          pairedAura: paired,
          meetingRole: role,
        },
        notifications: "granted",
      });
      await signIn();
      await screen.findByText("Kepler's Books & Literary Café");
      assertAccessible(`duo-blend/${scheme}/${auraId}+${paired}/${role}`);
    },
  );
});

describe("One Living Card minimalist chrome", () => {
  it("retires the 4-tab bottom TabBar, shield icon, and defensive safety banners", async () => {
    await reachLivingCard("light", "booked", "granted");
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryAllByRole("tab")).toHaveLength(0);
    expect(screen.getByRole("button", { name: LIVING_CARD.accountButton })).toBeTruthy();
    expect(screen.queryByText(/设置与安全|安全时段|认证公共安全空间|为什么是你们/)).toBeNull();
  });
});
