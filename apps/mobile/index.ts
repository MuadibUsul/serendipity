// The app's entry point. Everything below App is testable without a device;
// this file only picks the real platform pieces and enforces production env safety.
import {
  Outfit_200ExtraLight,
  Outfit_300Light,
  Outfit_500Medium,
  useFonts,
} from "@expo-google-fonts/outfit";
import { registerRootComponent } from "expo";
import { createElement } from "react";

import { createHttpApi, resolveApiRuntimeConfig } from "./src/api/http";
import { createMockApi } from "./src/api/mock";
import { App } from "./src/App";
import { expoNotificationPermissions } from "./src/platform/expo-notifications";
import { createBrowserSessionStorage } from "./src/platform/session-storage";

const sessionStorage = createBrowserSessionStorage();

// Note: Expo inlines dot-accessed `process.env.EXPO_PUBLIC_*` literals at build time.
const runtimeConfig = resolveApiRuntimeConfig(
  {
    EXPO_PUBLIC_APP_ENV: process.env.EXPO_PUBLIC_APP_ENV,
    EXPO_PUBLIC_API_URL: process.env.EXPO_PUBLIC_API_URL,
    EXPO_PUBLIC_MOCK_STATE: process.env.EXPO_PUBLIC_MOCK_STATE,
    EXPO_PUBLIC_MOCK_LATENCY_MS: process.env.EXPO_PUBLIC_MOCK_LATENCY_MS,
    EXPO_PUBLIC_ALLOW_SANDBOX: process.env.EXPO_PUBLIC_ALLOW_SANDBOX,
    EXPO_PUBLIC_TESTFLIGHT_DEMO: process.env.EXPO_PUBLIC_TESTFLIGHT_DEMO,
    NODE_ENV: process.env.NODE_ENV,
  },
  typeof __DEV__ === "boolean" ? __DEV__ : undefined,
);

const api =
  runtimeConfig.kind === "http"
    ? createHttpApi(runtimeConfig.apiUrl, {
        production: runtimeConfig.appEnv === "production",
        allowSandbox: runtimeConfig.allowSandbox,
        onSessionUpdated: (next) => {
          sessionStorage.save(next);
        },
      })
    : createMockApi({
        state: runtimeConfig.mockState,
        verification: "verified",
        latencyMs: runtimeConfig.mockLatencyMs,
      });

/**
 * Loads the Outfit faces the type scale names (packages/ui LOADED_FONTS).
 * The app renders at once; text uses the system font until they arrive.
 */
function Root() {
  useFonts({ Outfit_200ExtraLight, Outfit_300Light, Outfit_500Medium });
  return createElement(App, {
    api,
    notifications: expoNotificationPermissions,
    demoMode: runtimeConfig.kind === "mock",
    sessionStorage,
  });
}

registerRootComponent(Root);
