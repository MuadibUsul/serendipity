import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { BAY_AREA_LAUNCH_VENUES } from "@serendipity/db";
import { EXPO_PUSH_URL, PRIVACY_SAFE_PUSH_COPY } from "@serendipity/db/push";
import { SPY_CANON, SPY_DOMAINS, planMeeting } from "@serendipity/invitations";
import { scoreSoulmatePair } from "@serendipity/matching";
import { NO_FACTS, applyProposals, confirmFact } from "@serendipity/profile";
import type { FactKey, Facts } from "@serendipity/profile";

import { AdminApiClient, AdminApiError } from "../../apps/admin/src/api";
import { createHttpApi } from "../../apps/mobile/src/api/http";
import type { Fetch as MobileFetch } from "../../apps/mobile/src/api/http";
import { AI_PAGE, SIGN_IN } from "../../apps/mobile/src/copy";
import { loadApiSettings } from "../../services/api/src/settings.js";
import { createFullStackHarness } from "../support/full-stack-harness.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../..");
const CJK_RE = /[\u4e00-\u9fff]/;

function toMobileFetch(fetchImpl: typeof fetch): MobileFetch {
  return async (url, init) => {
    const res = await fetchImpl(url, {
      method: init.method,
      headers: init.headers,
      ...(init.body === undefined ? {} : { body: init.body }),
      ...(init.signal === undefined ? {} : { signal: init.signal }),
    });
    return {
      status: res.status,
      ok: res.ok,
      json: () => res.json() as Promise<unknown>,
    };
  };
}

function buildConfirmedFacts(entries: Readonly<Partial<Record<FactKey, unknown>>>): Facts {
  const now = new Date("2026-11-21T12:00:00Z");
  const proposals = Object.entries(entries).map(([key, value]) => ({
    key: key as FactKey,
    value,
    provenance: "explicit" as const,
    certainty: "high" as const,
  }));
  let facts = applyProposals(NO_FACTS, proposals, now).facts;
  for (const key of Object.keys(entries) as FactKey[]) {
    const res = confirmFact(facts, key, now);
    if (res.ok) facts = res.facts;
  }
  return facts;
}

describe("Round 6: Google Play Store & North America English-First Launch Preflight", () => {
  it("verifies apps/mobile/app.json English metadata, 1024x1024 RGBA adaptive-icon.png, and blocked Google Play policy-trap permissions", () => {
    const appJsonPath = resolve(REPO_ROOT, "apps/mobile/app.json");
    const rawAppJson = readFileSync(appJsonPath, "utf8");
    expect(CJK_RE.test(rawAppJson)).toBe(false);

    const parsed = JSON.parse(rawAppJson) as {
      expo: {
        name: string;
        splash: { backgroundColor: string };
        web: {
          name: string;
          shortName: string;
          lang: string;
          themeColor: string;
          backgroundColor: string;
        };
        ios: {
          bundleIdentifier: string;
          infoPlist: Record<string, unknown>;
        };
        android: {
          package: string;
          adaptiveIcon: { foregroundImage: string; backgroundColor: string };
          permissions: string[];
          blockedPermissions: string[];
        };
      };
    };

    expect(rawAppJson.toLowerCase()).not.toContain("#fff7f8");
    expect(parsed.expo.name).toBe("Serendip");
    expect(parsed.expo.splash.backgroundColor).toBe("#faf8f5");
    expect(parsed.expo.web.name).toBe("Serendip");
    expect(parsed.expo.web.shortName).toBe("Serendip");
    expect(parsed.expo.web.lang).toBe("en-US");
    expect(parsed.expo.web.themeColor).toBe("#faf8f5");
    expect(parsed.expo.web.backgroundColor).toBe("#faf8f5");
    expect(parsed.expo.ios.infoPlist["CFBundleDevelopmentRegion"]).toBe("en");
    expect(parsed.expo.ios.infoPlist["CFBundleDisplayName"]).toBe("Serendip");
    expect(parsed.expo.ios.infoPlist["NSMicrophoneUsageDescription"]).toBeUndefined();
    expect(parsed.expo.ios.infoPlist["NSSpeechRecognitionUsageDescription"]).toBeUndefined();
    expect(parsed.expo.android.package).toBe("app.serendip.android");
    expect(parsed.expo.android.adaptiveIcon.backgroundColor).toBe("#faf8f5");
    expect(parsed.expo.android.permissions).toEqual(["ACCESS_COARSE_LOCATION"]);

    // Round 8 Orb-free & built-in voice client removal verification
    for (const removedRel of [
      "apps/mobile/src/ui/VoiceOrb.tsx",
      "apps/mobile/src/platform/voice-stream.ts",
      "apps/mobile/src/platform/voice-stream.test.ts",
      "apps/mobile/src/screens/AiScreen.tsx",
    ]) {
      expect(existsSync(resolve(REPO_ROOT, removedRel))).toBe(false);
    }
    const sculpturalArt = readFileSync(
      resolve(REPO_ROOT, "apps/mobile/src/ui/SculpturalArt.tsx"),
      "utf8",
    );
    expect(sculpturalArt).not.toContain("WelcomeOrbitArt");

    const iconRel = parsed.expo.android.adaptiveIcon.foregroundImage;
    const iconPath = resolve(REPO_ROOT, "apps/mobile", iconRel);
    expect(existsSync(iconPath)).toBe(true);

    const png = readFileSync(iconPath);
    // PNG magic header: 89 50 4E 47 0D 0A 1A 0A, followed by IHDR chunk
    expect(
      png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    ).toBe(true);
    expect(png.subarray(12, 16).toString("ascii")).toBe("IHDR");
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    const bitDepth = png.readUInt8(24);
    const colorType = png.readUInt8(25);
    expect(width).toBe(1024);
    expect(height).toBe(1024);
    expect(bitDepth).toBe(8);
    expect(colorType).toBe(6); // 32-bit RGBA

    const blocked = new Set(parsed.expo.android.blockedPermissions);
    for (const trapPermission of [
      "android.permission.RECORD_AUDIO",
      "com.google.android.gms.permission.AD_ID",
      "android.permission.READ_MEDIA_IMAGES",
      "android.permission.READ_MEDIA_VIDEO",
      "android.permission.READ_MEDIA_AUDIO",
      "android.permission.ACCESS_FINE_LOCATION",
      "android.permission.ACCESS_BACKGROUND_LOCATION",
      "android.permission.READ_CONTACTS",
      "android.permission.WRITE_CONTACTS",
      "android.permission.READ_EXTERNAL_STORAGE",
      "android.permission.WRITE_EXTERNAL_STORAGE",
      "android.permission.SYSTEM_ALERT_WINDOW",
    ]) {
      expect(blocked.has(trapPermission)).toBe(true);
    }
  });

  it("validates apps/mobile/eas.json (.aab app-bundle), GOOGLE_PLAY_LAUNCH.md, and CSP-clean website/delete-account.html + Nginx routes", async () => {
    const mobileRoot = resolve(REPO_ROOT, "apps/mobile");
    const easJson = JSON.parse(readFileSync(resolve(mobileRoot, "eas.json"), "utf8")) as {
      build: {
        preview: { android: { buildType: string } };
        production: {
          android: { buildType: string; autoIncrement: boolean };
          env: Record<string, string>;
        };
      };
      submit: {
        production: { android: { track: string; releaseStatus: string } };
      };
    };

    expect(easJson.build.production.android.buildType).toBe("app-bundle");
    expect(easJson.build.production.android.autoIncrement).toBe(true);
    expect(easJson.build.production.env["EXPO_PUBLIC_APP_ENV"]).toBe("production");
    expect(easJson.build.production.env["EXPO_PUBLIC_API_URL"]).toBe(
      "https://api.meetserendip.com",
    );
    expect(easJson.build.preview.android.buildType).toBe("apk");
    expect(easJson.submit.production.android.track).toBe("internal");

    // Validate against @expo/eas-json schema validator when resolvable in the workspace
    interface EasJsonModule {
      readonly EasJsonAccessor?: {
        readonly fromProjectPath: (p: string) => unknown;
      };
      readonly EasJsonUtils?: {
        readonly getBuildProfileAsync: (
          a: unknown,
          platform: string,
          profile: string,
        ) => Promise<{ readonly buildType?: string }>;
        readonly getSubmitProfileAsync: (
          a: unknown,
          platform: string,
          profile: string,
        ) => Promise<{ readonly track?: string }>;
      };
    }
    const loadModule = createRequire(resolve(REPO_ROOT, "package.json")) as (id: string) => unknown;
    let easJsonPkg: EasJsonModule | null = null;
    try {
      const loaded = loadModule("@expo/eas-json");
      if (typeof loaded === "object" && loaded !== null) {
        easJsonPkg = loaded;
      }
    } catch {
      easJsonPkg = null;
    }
    if (easJsonPkg?.EasJsonAccessor && easJsonPkg.EasJsonUtils) {
      const accessor = easJsonPkg.EasJsonAccessor.fromProjectPath(mobileRoot);
      const prodAndroid = await easJsonPkg.EasJsonUtils.getBuildProfileAsync(
        accessor,
        "android",
        "production",
      );
      expect(prodAndroid.buildType).toBe("app-bundle");
      const submitAndroid = await easJsonPkg.EasJsonUtils.getSubmitProfileAsync(
        accessor,
        "android",
        "production",
      );
      expect(submitAndroid.track).toBe("internal");
    }

    const mobilePkg = JSON.parse(readFileSync(resolve(mobileRoot, "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(mobilePkg.scripts["android:play"]).toContain(
      "eas build --platform android --profile production",
    );
    expect(mobilePkg.scripts["android:submit"]).toContain(
      "eas submit --platform android --profile production",
    );
    expect(mobilePkg.scripts["android:apk"]).toContain(
      "eas build --platform android --profile preview",
    );

    const launchDoc = readFileSync(resolve(mobileRoot, "GOOGLE_PLAY_LAUNCH.md"), "utf8");
    expect(launchDoc).toContain("app.serendip.android");
    expect(launchDoc).toContain("https://meetserendip.com/delete-account.html");
    expect(launchDoc).toContain("18 and over");
    expect(launchDoc).toContain("com.google.android.gms.permission.AD_ID");

    // Mandatory Google Play Web Account Deletion URL & strict CSP compliance
    const deleteHtmlPath = resolve(REPO_ROOT, "website/delete-account.html");
    expect(existsSync(deleteHtmlPath)).toBe(true);
    const deleteHtml = readFileSync(deleteHtmlPath, "utf8");
    expect(CJK_RE.test(deleteHtml)).toBe(false);
    expect(deleteHtml).toContain('<html lang="en">');
    expect(deleteHtml).toContain('href="https://meetserendip.com/delete-account.html"');
    expect(deleteHtml).not.toMatch(/<style\b/i);
    expect(deleteHtml).not.toMatch(/\sstyle\s*=/i);

    const scriptMatches = [...deleteHtml.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    expect(scriptMatches.length).toBeGreaterThanOrEqual(1);
    let sawJsonLd = false;
    for (const match of scriptMatches) {
      const attrs = match[1] ?? "";
      const body = (match[2] ?? "").trim();
      if (/\bsrc\s*=/i.test(attrs)) {
        // External same-origin scripts (./site-config.js, ./main.js) must have zero inline JS body
        expect(body).toBe("");
        expect(attrs).toMatch(/src="\.\/[a-z0-9-]+\.js"/);
      } else {
        // Inline scripts must strictly be non-executable JSON-LD structured data
        expect(attrs).toContain('type="application/ld+json"');
        const ld = JSON.parse(body) as { "@type"?: string; url?: string };
        expect(ld["@type"]).toBe("WebPage");
        expect(ld.url).toBe("https://meetserendip.com/delete-account.html");
        sawJsonLd = true;
      }
    }
    expect(sawJsonLd).toBe(true);

    for (const linkedFile of [
      "website/sitemap.xml",
      "website/privacy.html",
      "website/index.html",
      "website/support.html",
    ]) {
      const content = readFileSync(resolve(REPO_ROOT, linkedFile), "utf8");
      expect(content).toContain("delete-account.html");
    }

    const nginxConf = readFileSync(resolve(REPO_ROOT, "infra/docker/website.nginx.conf"), "utf8");
    expect(nginxConf).toContain("location = /delete-account.html");
    expect(nginxConf).toContain("location = /delete-account");
  });

  it("defaults /v1/agent/*, matching copy, lock-screen push notifications, and Admin 403 errors to North America English while preserving explicit +86/CNY/GZ_CORE compatibility", async () => {
    // 1. Lock-screen push copy is 100% English & zero-PII
    for (const entry of Object.values(PRIVACY_SAFE_PUSH_COPY)) {
      expect(entry.title).toBe("Serendip");
      expect(CJK_RE.test(entry.body)).toBe(false);
    }

    // 2. North America pair produces English matchReasons & icebreakerQuestion; GZ_CORE preserves Chinese
    const nycA = buildConfirmedFacts({
      "self.city_region": "US_NYC",
      "self.gender": "woman",
      "seeking.genders": ["man"],
      "self.birth_year": 1996,
      "self.relationship_goal": "long_term",
      "seeking.relationship_goals": ["long_term"],
      "self.interests": ["coffee", "books", "art"],
      "self.attachment_style": "secure_anchor",
      "self.conflict_repair": "gentle_reassurance",
      "self.conversation_depth": "deep_philosophical",
      "self.novelty_drive": "balanced_rhythm",
    });
    const nycB = buildConfirmedFacts({
      "self.city_region": "US_NYC",
      "self.gender": "man",
      "seeking.genders": ["woman"],
      "self.birth_year": 1995,
      "self.relationship_goal": "long_term",
      "seeking.relationship_goals": ["long_term"],
      "self.interests": ["coffee", "books", "jazz"],
      "self.attachment_style": "secure_anchor",
      "self.conflict_repair": "pause_then_repair",
      "self.conversation_depth": "attentive_listener",
      "self.novelty_drive": "balanced_rhythm",
    });
    const nycEval = scoreSoulmatePair(
      { userId: "nyc-a", facts: nycA },
      { userId: "nyc-b", facts: nycB },
    );
    expect(nycEval.eligible).toBe(true);
    if (!nycEval.eligible) throw new Error("Expected NYC pair to be eligible");
    expect(nycEval.matchReasons.length).toBe(3);
    expect(nycEval.matchReasons.every((r) => !CJK_RE.test(r))).toBe(true);
    expect(CJK_RE.test(nycEval.icebreakerQuestion)).toBe(false);

    const gzA = buildConfirmedFacts({
      "self.city_region": "GZ_CORE",
      "self.interests": ["coffee"],
    });
    const gzB = buildConfirmedFacts({
      "self.city_region": "GZ_CORE",
      "self.interests": ["coffee"],
    });
    const gzEval = scoreSoulmatePair(
      { userId: "gz-a", facts: gzA },
      { userId: "gz-b", facts: gzB },
    );
    expect(gzEval.eligible).toBe(true);
    if (!gzEval.eligible) throw new Error("Expected GZ pair to be eligible");
    expect(gzEval.matchReasons.some((r) => CJK_RE.test(r))).toBe(true);

    // 3. /v1/agent/skill.md, /v1/agent/register, /v1/agent/pair/* NA defaults + +86/CNY backward compatibility + Admin 403 English parity
    const h = await createFullStackHarness({
      env: "prod",
      operatorTokens: ["op_round6_preflight_token_high_entropy_36b"],
    });
    try {
      const skillRes = await h.api.app.inject({ method: "GET", url: "/v1/agent/skill.md" });
      expect(skillRes.statusCode).toBe(200);
      expect(CJK_RE.test(skillRes.body)).toBe(false);
      expect(skillRes.body).toContain('"city": "US_SV"');
      expect(skillRes.body).toContain('"currency": "USD"');

      const mobile = createHttpApi("https://api.meetserendip.com", {
        production: true,
        fetchImpl: toMobileFetch(h.fetchImpl),
      });
      if (
        !mobile.claimAgentCode ||
        !mobile.getProfile ||
        !mobile.startAgentPair ||
        !mobile.pollAgentPair
      ) {
        throw new Error("Expected mobile onboarding methods");
      }

      // Zero-region /v1/agent/register defaults to US_SV (Silicon Valley) & USD ($35 = 3500 minor)
      const naReg = (
        await h.api.app.inject({
          method: "POST",
          url: "/v1/agent/register",
          payload: {
            agent_name: "claude",
            profile: { gender: "woman", seeking: ["man"], birth_year: 1996 },
          },
        })
      ).json<{ claim_code: string; agent_token: string }>();

      const naClaim = await mobile.claimAgentCode(naReg.claim_code);
      if (!naClaim.ok) throw new Error("expected NA claim success");
      const naHomeBeforeSync = await mobile.home(naClaim.session);
      expect(naHomeBeforeSync.schedulingMissing).toEqual(["self.city_region", "self.availability"]);
      const naProfile = await mobile.getProfile(naClaim.session);
      const naCity = naProfile.approved?.facts.find((f) => f.key === "self.city_region")?.value;
      const naBudget = naProfile.approved?.facts.find((f) => f.key === "date.budget_per_person")
        ?.value as { currency: string; max_minor: number } | undefined;
      expect(naCity).toBe("US_SV");
      expect(naBudget).toEqual({ currency: "USD", max_minor: 3500 });

      // Once the user's AI explicitly syncs city + free hours, schedulingMissing becomes []
      const syncRes = await h.api.app.inject({
        method: "POST",
        url: "/v1/agent/sync",
        headers: { authorization: `Bearer ${naReg.agent_token}` },
        payload: {
          profile: {
            city: "US_SV",
            availability: [{ day: "sat", from: "14:00", to: "18:00" }],
          },
        },
      });
      expect(syncRes.statusCode).toBe(200);
      const naHomeReady = await mobile.home(naClaim.session);
      expect(naHomeReady.schedulingMissing).toEqual([]);

      // Zero-region /v1/agent/pair/:code/complete also defaults to US_SV & USD
      const pair = await mobile.startAgentPair();
      const pairDone = await h.api.app.inject({
        method: "POST",
        url: `/v1/agent/pair/${pair.pairCode}/complete`,
        payload: { agent_name: "chatgpt", profile: { gender: "man", seeking: ["woman"] } },
      });
      expect(pairDone.statusCode).toBe(200);
      const polled = await mobile.pollAgentPair(pair.pairCode);
      if (polled.status !== "completed" || polled.session === null) {
        throw new Error("expected completed pair session");
      }
      const pairProfile = await mobile.getProfile(polled.session);
      expect(pairProfile.approved?.facts.find((f) => f.key === "self.city_region")?.value).toBe(
        "US_SV",
      );
      // Missing birth_year on minimal pair profile surfaces in schedulingMissing on GET /v1/home -> Mobile home()
      const pairHome = await mobile.home(polled.session);
      expect(pairHome.schedulingMissing).toContain("self.birth_year");

      // Explicit +86 phone / CNY preserves GZ_CORE + CNY 15000 backward compatibility
      const cnReg = (
        await h.api.app.inject({
          method: "POST",
          url: "/v1/agent/register",
          payload: {
            agent_name: "openclaw",
            phone: "+8613800138123",
            profile: { currency: "CNY", gender: "woman", seeking: ["man"] },
          },
        })
      ).json<{ claim_code: string }>();
      const cnClaim = await mobile.claimAgentCode(cnReg.claim_code);
      if (!cnClaim.ok) throw new Error("expected CN claim success");
      const cnProfile = await mobile.getProfile(cnClaim.session);
      expect(cnProfile.approved?.facts.find((f) => f.key === "self.city_region")?.value).toBe(
        "GZ_CORE",
      );
      expect(
        cnProfile.approved?.facts.find((f) => f.key === "date.budget_per_person")?.value,
      ).toEqual({ currency: "CNY", max_minor: 15_000 });

      // AdminApiClient surfaces pure English 403 message when a non-operator C-end token hits /v1/admin/*
      const nowMs = h.now().getTime();
      const admin = new AdminApiClient({
        getBaseUrl: () => "https://api.meetserendip.com",
        getSession: () => ({
          operatorId: naClaim.session.userId,
          mode: "api_otp",
          accessToken: naClaim.session.tokens?.accessToken ?? "",
          accessExpiresAtMs: nowMs + 3_600_000,
          refreshToken: naClaim.session.tokens?.refreshToken ?? "",
          refreshExpiresAtMs: nowMs + 86_400_000,
          authenticatedAtMs: nowMs,
        }),
        onSessionUpdated: () => undefined,
        fetchImpl: h.fetchImpl,
        now: () => nowMs,
      });
      await expect(admin.getOverview()).rejects.toThrow(AdminApiError);
      await expect(admin.getOverview()).rejects.toThrow(
        "This account does not have operator console permissions (403 Forbidden).",
      );
    } finally {
      await h.close();
    }
  });

  it("verifies Round 9 passwordless AI-only onboarding default, 120-exchange Spy-Craft canon over HTTP, 16 Bay Area launch venues, and lightweight prod cold-start settings", async () => {
    // (a) SignInScreen hides 'Sign in with phone' by default & leads with Silicon Valley (US_SV) + San Francisco (US_SF)
    const signInSrc = readFileSync(
      resolve(REPO_ROOT, "apps/mobile/src/screens/SignInScreen.tsx"),
      "utf8",
    );
    expect(signInSrc).toContain('process.env.EXPO_PUBLIC_ENABLE_PHONE_AUTH === "true"');
    expect(signInSrc).toMatch(/allowPhoneSignIn\s*(?:\?|&&)[\s\S]*?SIGN_IN\.usePhoneSignIn/);
    const easRaw = readFileSync(resolve(REPO_ROOT, "apps/mobile/eas.json"), "utf8");
    expect(easRaw).not.toContain('"EXPO_PUBLIC_ENABLE_PHONE_AUTH": "true"');
    expect(AI_PAGE.cities[0].code).toBe("US_SV");
    expect(AI_PAGE.cities[1].code).toBe("US_SF");
    expect(signInSrc).toContain("export const AI_WEB_PROMPT");
    expect(signInSrc).toContain('{"city":"US_SV"');
    expect(SIGN_IN.pasteAiPlaceholder).toContain('"city":"US_SV"');

    // (b) SPY_CANON provides 120 distinct [en, zh] Cultural Spy-Craft exchanges across all 12 domains
    expect(SPY_DOMAINS).toHaveLength(12);
    const seenCallsEn = new Set<string>();
    const seenRepliesEn = new Set<string>();
    let totalExchanges = 0;
    for (const domain of SPY_DOMAINS) {
      const list = SPY_CANON[domain];
      expect(list.length).toBeGreaterThanOrEqual(10);
      for (const ex of list) {
        expect(ex.call[0].trim().length).toBeGreaterThan(10);
        expect(ex.call[1].trim().length).toBeGreaterThan(4);
        expect(ex.reply[0].trim().length).toBeGreaterThan(6);
        expect(ex.reply[1].trim().length).toBeGreaterThan(4);
        expect(ex.nod[0].trim().length).toBeGreaterThan(2);
        expect(ex.nod[1].trim().length).toBeGreaterThan(1);
        seenCallsEn.add(ex.call[0]);
        seenRepliesEn.add(ex.reply[0]);
        totalExchanges += 1;
      }
    }
    expect(totalExchanges).toBe(120);
    expect(seenCallsEn.size).toBe(120);
    expect(seenRepliesEn.size).toBe(120);

    // End-to-end HTTP -> createHttpApi asymmetric Spy-Craft MeetingBrief parity + zero free-text leakage
    const h = await createFullStackHarness({ env: "prod", paidBookingEnabled: false });
    try {
      const mobile = createHttpApi("https://api.meetserendip.com", {
        production: true,
        fetchImpl: toMobileFetch(h.fetchImpl),
      });
      if (!mobile.claimAgentCode || !mobile.getDateStage) {
        throw new Error("Expected mobile claimAgentCode and getDateStage");
      }

      const regA = (
        await h.api.app.inject({
          method: "POST",
          url: "/v1/agent/register",
          payload: {
            agent_name: "claude",
            profile: { city: "US_SV", gender: "woman", seeking: ["man"], birth_year: 1997 },
          },
        })
      ).json<{ user_id: string; claim_code: string }>();
      const regB = (
        await h.api.app.inject({
          method: "POST",
          url: "/v1/agent/register",
          payload: {
            agent_name: "gemini",
            profile: { city: "US_SF", gender: "man", seeking: ["woman"], birth_year: 1995 },
          },
        })
      ).json<{ user_id: string; claim_code: string }>();

      const plan = planMeeting(
        "bookstore_cafe",
        { style: "quiet", conversation: "deep" },
        { style: "lively", conversation: "playful" },
        ["scifi_tech", "private_secret_marker_99"],
      );
      expect(JSON.stringify(plan)).not.toContain("private_secret_marker_99");
      expect(plan.domain).toBe("scifi_tech");
      expect(plan.initiator).toBe("B");

      const arranged = h.seedInvitedDate({
        userA: regA.user_id,
        userB: regB.user_id,
        region: "US_SV",
        venueName: "Kepler's Books & Literary Café",
        venueAddress: "1010 El Camino Real, Menlo Park, CA 94025",
        venueCategory: "bookstore_cafe",
        venueNeighborhood: "Menlo Park",
        meetingPlan: plan,
        arranged: true,
      });

      const claimA = await mobile.claimAgentCode(regA.claim_code);
      const claimB = await mobile.claimAgentCode(regB.claim_code);
      if (!claimA.ok || !claimB.ok) throw new Error("Expected claims to succeed");

      const homeA = await mobile.home(claimA.session);
      const homeB = await mobile.home(claimB.session);
      const stageA = await mobile.getDateStage(claimA.session, arranged.id);
      const stageB = await mobile.getDateStage(claimB.session, arranged.id);

      expect(homeA.upcoming?.meeting?.role).toBe("reply");
      expect(homeB.upcoming?.meeting?.role).toBe("ask");
      expect(stageA.meeting?.role).toBe("reply");
      expect(stageB.meeting?.role).toBe("ask");
      expect(stageA.meeting?.call).toBeTruthy();
      expect(stageA.meeting?.reply).toBeTruthy();
      expect(stageA.meeting?.nod).toBeTruthy();
      expect(stageA.meeting?.call).toBe(stageB.meeting?.call);
      expect(stageA.meeting?.reply).toBe(stageB.meeting?.reply);
      expect(stageA.meeting?.nod).toBe(stageB.meeting?.nod);
      expect(stageA.meeting?.phrase).toBe(
        `${stageA.meeting?.call ?? ""} — ${stageA.meeting?.reply ?? ""}`,
      );
      expect(JSON.stringify(stageA.meeting)).not.toContain("private_secret_marker_99");
      expect(stageA.meeting?.tip).not.toBe(stageB.meeting?.tip);
    } finally {
      await h.close();
    }

    // (c) BAY_AREA_LAUNCH_VENUES contains 16 real US_SV + US_SF verified public venues inside 10:00–21:30
    expect(BAY_AREA_LAUNCH_VENUES).toHaveLength(16);
    const svVenues = BAY_AREA_LAUNCH_VENUES.filter((v) => v.region === "US_SV");
    const sfVenues = BAY_AREA_LAUNCH_VENUES.filter((v) => v.region === "US_SF");
    expect(svVenues).toHaveLength(9);
    expect(sfVenues).toHaveLength(7);
    expect(svVenues.some((v) => v.name === "Kepler's Books & Literary Café")).toBe(true);
    for (const v of BAY_AREA_LAUNCH_VENUES) {
      expect(v.isPublicSpace).toBe(true);
      expect(v.currency).toBe("USD");
      expect(v.safeStartMinute).toBeGreaterThanOrEqual(600); // >= 10:00
      expect(v.safeEndMinute).toBeLessThanOrEqual(1290); // <= 21:30
      expect(v.safeEndMinute - v.safeStartMinute).toBeGreaterThanOrEqual(60);
    }

    // (d) Lightweight prod cold-start loadApiSettings succeeds without SMS, KYC, AI, or PUSH_WEBHOOK_KEY
    const coldStartEnv: Record<string, string> = {
      APP_ENV: "prod",
      DATABASE_URL:
        "postgresql://serendipity_app:Str0ng-Pr0d-Pass!@pg.prod.serendip.internal:5432/serendipity_prod?sslmode=verify-full",
      SECRET_STORE: "aws-sm://us-west-1/serendip-prod",
      AUTH_SECRET: "xK9#vP2$mN7qR5wZ1!bL8yT4jF6cH3gA_ColdStart",
      CORS_ORIGINS: "https://meetserendip.com,https://app.meetserendip.com",
      FEATURE_REQUIRE_KYC: "false",
      FEATURE_PAID_BOOKING: "false",
      FEATURE_A2A_NEGOTIATION: "true",
      FEATURE_LIVE_CHAT: "true",
      PUSH_WEBHOOK_URL: EXPO_PUSH_URL,
    };
    const coldLoaded = loadApiSettings(coldStartEnv);
    expect(coldLoaded.ok).toBe(true);
    if (!coldLoaded.ok) throw new Error("Expected cold-start prod loadApiSettings to succeed");
    expect(coldLoaded.settings.app.features.requireKyc).toBe(false);
    expect(coldLoaded.settings.app.features.paidBooking).toBe(false);
    expect(coldLoaded.settings.providers.sms).toBeNull();
    expect(coldLoaded.settings.providers.identity).toBeNull();
    expect(coldLoaded.settings.providers.ai).toBeNull();
    expect(coldLoaded.settings.providers.push).toEqual({
      endpoint: EXPO_PUSH_URL,
      apiKey: "",
    });

    // Fail-closed guard: enabling FEATURE_REQUIRE_KYC=true in prod still requires IDENTITY_PROVIDER_*
    const kycRequiredWithoutCreds = loadApiSettings({
      ...coldStartEnv,
      FEATURE_REQUIRE_KYC: "true",
    });
    expect(kycRequiredWithoutCreds.ok).toBe(false);
  });
});
