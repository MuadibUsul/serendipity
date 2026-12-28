import { PRE_CONNECT_AURA, RADIUS, SPACE, sanitizeAuraId } from "@serendipity/ui";
import type { AuraId, ColorScheme } from "@serendipity/ui";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { Platform, StatusBar, View } from "react-native";
import {
  SafeAreaProvider,
  initialWindowMetrics,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import type { Metrics } from "react-native-safe-area-context";

import { HttpApiError } from "./api/http";
import type { Api, Home, Me } from "./api/types";
import { COMMON } from "./copy";
import { parseDeepLinkTab, reactNativeDeepLinks } from "./platform/deep-link";
import type { DeepLinkSource } from "./platform/deep-link";
import type { NotificationPermissions, NotificationStatus } from "./platform/notifications";
import type { SessionStorage } from "./platform/session-storage";
import { LivingCardScreen } from "./screens/LivingCardScreen";
import { NotificationPrimerScreen } from "./screens/NotificationPrimerScreen";
import { SignInScreen } from "./screens/SignInScreen";
import { INITIAL, reduce } from "./shell/state";
import type { Session, ShellState, Tab } from "./shell/state";
import { AppText } from "./ui/AppText";
import { Button } from "./ui/Button";
import { Glass } from "./ui/Glass";
import { Screen } from "./ui/Screen";
import { PageSkeleton } from "./ui/Skeleton";
import { ThemeProvider, usePalette, useTheme } from "./ui/theme";

export interface AppProps {
  readonly api: Api;
  readonly notifications: NotificationPermissions;
  /** Fixed colour scheme (tests, previews); the system's otherwise. */
  readonly scheme?: ColorScheme;
  /** Safe-area metrics to start with (tests); measured on a device. */
  readonly safeAreaMetrics?: Metrics | null;
  /** The clock (tests fix it); the device's otherwise. */
  readonly now?: () => Date;
  /** Whether to show demo OTP hints on the sign-in screen (defaults to false in production). */
  readonly demoMode?: boolean;
  /** Optional persistent session storage across reloads. */
  readonly sessionStorage?: SessionStorage;
  /** Optional deep-link URL source (defaults to React Native Linking). */
  readonly deepLinks?: DeepLinkSource;
}

const deviceClock = () => new Date();

const auraMemoryCache = new Map<string, AuraId>();

function auraCacheKey(userId: string): string {
  return `serendip.aura.${userId}`;
}

function webLocalStorage(): Storage | undefined {
  return (globalThis as { readonly localStorage?: Storage }).localStorage;
}

function loadCachedAura(userId: string): AuraId | null {
  const mem = auraMemoryCache.get(userId);
  if (mem !== undefined) return mem;
  try {
    const raw = webLocalStorage()?.getItem(auraCacheKey(userId)) ?? null;
    if (raw === null) return null;
    return sanitizeAuraId(raw, PRE_CONNECT_AURA);
  } catch {
    return null;
  }
}

function saveCachedAura(userId: string, aura: AuraId): void {
  auraMemoryCache.set(userId, aura);
  try {
    webLocalStorage()?.setItem(auraCacheKey(userId), aura);
  } catch {
    // Ignore WebStorage quota / unavailable errors.
  }
}

function clearCachedAura(userId?: string): void {
  if (userId !== undefined) {
    auraMemoryCache.delete(userId);
    try {
      webLocalStorage()?.removeItem(auraCacheKey(userId));
    } catch {
      // Ignore WebStorage errors.
    }
  }
}

function ThemedStatusBar() {
  const { scheme } = useTheme();
  return <StatusBar barStyle={scheme === "dark" ? "light-content" : "dark-content"} />;
}

export function App({
  api,
  notifications,
  scheme,
  safeAreaMetrics = initialWindowMetrics,
  now = deviceClock,
  demoMode = false,
  sessionStorage,
  deepLinks = reactNativeDeepLinks,
}: AppProps) {
  return (
    <SafeAreaProvider initialMetrics={safeAreaMetrics}>
      <ThemeProvider {...(scheme === undefined ? {} : { scheme })}>
        <ThemedStatusBar />
        <Shell
          api={api}
          notifications={notifications}
          now={now}
          demoMode={demoMode}
          sessionStorage={sessionStorage}
          deepLinks={deepLinks}
        />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

function initialShellState(sessionStorage?: SessionStorage): ShellState {
  const restored = sessionStorage?.load() ?? null;
  return restored === null ? INITIAL : { phase: "main", session: restored, tab: "ai" };
}

function pushPlatform(): "ios" | "android" | "web" {
  if (Platform.OS === "ios") return "ios";
  if (Platform.OS === "android") return "android";
  return "web";
}

function Shell({
  api,
  notifications,
  now,
  demoMode,
  sessionStorage,
  deepLinks,
}: {
  readonly api: Api;
  readonly notifications: NotificationPermissions;
  readonly now: () => Date;
  readonly demoMode: boolean;
  readonly sessionStorage?: SessionStorage | undefined;
  readonly deepLinks: DeepLinkSource;
}) {
  const [state, dispatch] = useReducer(reduce, sessionStorage, initialShellState);
  const [notificationStatus, setNotificationStatus] = useState<NotificationStatus>("unavailable");
  const { setPersonalAura, setPairedAura, setAuraOverride } = useTheme();

  useEffect(() => {
    if (state.phase === "signed_out") {
      setPersonalAura(PRE_CONNECT_AURA);
      setPairedAura(null);
      setAuraOverride(null);
      return;
    }
    if (sessionStorage !== undefined) {
      const cached = loadCachedAura(state.session.userId);
      if (cached !== null) {
        setPersonalAura(cached);
      }
    }
  }, [sessionStorage, setAuraOverride, setPairedAura, setPersonalAura, state]);

  useEffect(() => {
    let active = true;
    void notifications
      .status()
      .then((s) => {
        if (active) setNotificationStatus(s);
      })
      .catch(() => {
        if (active) setNotificationStatus("unavailable");
      });
    return () => {
      active = false;
    };
  }, [notifications]);

  // Route incoming deep links (`serendip://dates`, etc.) and notification taps
  // immediately when signed in, or queue as `pendingTab` across auth hydration.
  useEffect(() => {
    let active = true;
    const handleUrl = (url: string | null) => {
      if (!active) return;
      const tab = parseDeepLinkTab(url);
      if (tab !== null) {
        dispatch({ type: "deep_link_received", tab });
      }
    };
    void deepLinks
      .getInitialURL()
      .then(handleUrl)
      .catch(() => undefined);
    const unsubDeepLink = deepLinks.subscribe(handleUrl);
    const unsubPushTap = notifications.subscribeTap?.(handleUrl);
    return () => {
      active = false;
      unsubDeepLink();
      unsubPushTap?.();
    };
  }, [deepLinks, notifications]);

  // Keep Shell state synchronized with storage updates (e.g. 401 token refresh
  // rotation, unrecoverable 401 sign-out, or async native keychain hydration).
  useEffect(() => {
    if (sessionStorage === undefined) return;
    const unsubscribe = sessionStorage.subscribe?.((next) => {
      if (next === null) {
        dispatch({ type: "signed_out" });
      } else {
        dispatch({ type: "session_refreshed", session: next });
        dispatch({ type: "signed_in", session: next, notifications: "unavailable" });
      }
    });
    if (sessionStorage.hydrate !== undefined) {
      void sessionStorage.hydrate().catch(() => undefined);
    }
    return () => {
      unsubscribe?.();
    };
  }, [sessionStorage]);

  const currentUserId = state.phase === "main" ? state.session.userId : null;
  const activeSession = state.phase === "main" ? state.session : null;

  useEffect(() => {
    if (
      activeSession === null ||
      currentUserId === null ||
      notificationStatus !== "granted" ||
      api.registerPushToken === undefined
    ) {
      return;
    }
    let cancelled = false;
    const register = async () => {
      let token: string | null = null;
      if (notifications.pushToken !== undefined) {
        token = await notifications.pushToken().catch(() => null);
      } else if (demoMode) {
        token = `demo-device-${currentUserId}`;
      }
      if (!cancelled && token !== null && token !== "" && api.registerPushToken !== undefined) {
        await api.registerPushToken(activeSession, pushPlatform(), token).catch(() => undefined);
      }
    };
    void register();
    return () => {
      cancelled = true;
    };
  }, [activeSession, api, currentUserId, demoMode, notificationStatus, notifications]);

  const signedIn = useCallback(
    async (session: Session) => {
      sessionStorage?.save(session);
      const status = await notifications.status().catch((): NotificationStatus => "unavailable");
      setNotificationStatus(status);
      dispatch({ type: "signed_in", session, notifications: status });
    },
    [notifications, sessionStorage],
  );

  const signOut = useCallback(
    (sessionToLogout?: Session) => {
      if (sessionToLogout !== undefined) {
        void api.logout?.(sessionToLogout).catch(() => undefined);
        clearCachedAura(sessionToLogout.userId);
      }
      setPersonalAura(PRE_CONNECT_AURA);
      setPairedAura(null);
      setAuraOverride(null);
      sessionStorage?.save(null);
      dispatch({ type: "signed_out" });
    },
    [api, sessionStorage, setAuraOverride, setPairedAura, setPersonalAura],
  );

  switch (state.phase) {
    case "signed_out":
      return (
        <SignInScreen
          api={api}
          demoMode={demoMode}
          onSignedIn={(session) => void signedIn(session)}
        />
      );
    case "notification_primer":
      return (
        <NotificationPrimerScreen
          notifications={notifications}
          onDecided={(status) => {
            setNotificationStatus(status);
            dispatch({ type: "notifications_decided" });
          }}
        />
      );
    case "main":
      return (
        <Main
          key={state.session.userId}
          api={api}
          now={now}
          session={state.session}
          persistAura={sessionStorage !== undefined}
          tab={state.tab}
          onTab={(tab) => {
            dispatch({ type: "tab_selected", tab });
          }}
          notificationStatus={notificationStatus}
          onOpenNotificationPrimer={() => {
            dispatch({ type: "open_notification_primer" });
          }}
          onEnableNotifications={() => {
            void notifications
              .request()
              .then(setNotificationStatus)
              .catch(() => {
                setNotificationStatus("unavailable");
              });
          }}
          onSignOut={() => {
            signOut(state.session);
          }}
        />
      );
    default:
      return assertNever(state);
  }
}

type Load =
  | { readonly kind: "loading" }
  | { readonly kind: "failed" }
  | {
      readonly kind: "ready";
      readonly home: Home;
      readonly degraded: boolean;
      readonly refreshing: boolean;
    };

function useHome(api: Api, session: Session, onUnauthenticated: () => void) {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const onUnauthenticatedRef = useRef(onUnauthenticated);
  useEffect(() => {
    onUnauthenticatedRef.current = onUnauthenticated;
  }, [onUnauthenticated]);

  useEffect(() => {
    let live = true;
    api.home(session).then(
      (home) => {
        if (live) {
          setLoad({ kind: "ready", home, degraded: false, refreshing: false });
        }
      },
      (err: unknown) => {
        if (!live) return;
        if (err instanceof HttpApiError && err.status === 401) {
          setLoad({ kind: "loading" });
          onUnauthenticatedRef.current();
          return;
        }
        setLoad((current) =>
          current.kind === "ready"
            ? { kind: "ready", home: current.home, degraded: true, refreshing: false }
            : { kind: "failed" },
        );
      },
    );
    return () => {
      live = false;
    };
  }, [api, session, attempt]);

  const retry = useCallback(() => {
    setLoad((current) =>
      current.kind === "ready" ? { ...current, refreshing: true } : { kind: "loading" },
    );
    setAttempt((n) => n + 1);
  }, []);

  const refresh = useCallback(() => {
    setLoad((current) => (current.kind === "ready" ? { ...current, refreshing: true } : current));
    setAttempt((n) => n + 1);
  }, []);

  const setMe = useCallback((me: Me) => {
    setLoad((current) =>
      current.kind === "ready" ? { ...current, home: { ...current.home, me } } : current,
    );
  }, []);

  return { load, retry, refresh, setMe };
}

function DegradedNetworkBar({
  refreshing,
  onRetry,
}: {
  readonly refreshing: boolean;
  readonly onRetry: () => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View
      style={{
        paddingTop: Math.max(insets.top, SPACE.sm),
        paddingHorizontal: SPACE.lg,
        paddingBottom: SPACE.xs,
      }}
    >
      <Glass
        raised
        radius={RADIUS.lg}
        style={{
          paddingHorizontal: SPACE.lg,
          paddingVertical: SPACE.sm,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: SPACE.sm,
          flexWrap: "wrap",
        }}
      >
        <View style={{ flex: 1 }}>
          <AppText variant="footnote" color="textSecondary" live="polite">
            {COMMON.offlineBanner}
          </AppText>
        </View>
        <Button
          label={refreshing ? COMMON.refreshing : COMMON.retry}
          variant="plain"
          disabled={refreshing}
          onPress={onRetry}
        />
      </Glass>
    </View>
  );
}

function Main({
  api,
  now,
  session,
  persistAura,
  tab,
  onTab,
  notificationStatus,
  onOpenNotificationPrimer,
  onEnableNotifications,
  onSignOut,
}: {
  readonly api: Api;
  readonly now: () => Date;
  readonly session: Session;
  readonly persistAura: boolean;
  readonly tab: Tab;
  readonly onTab: (tab: Tab) => void;
  readonly notificationStatus: NotificationStatus;
  readonly onOpenNotificationPrimer: () => void;
  readonly onEnableNotifications: () => void;
  readonly onSignOut: () => void;
}) {
  const palette = usePalette();
  const { setPersonalAura } = useTheme();
  const { load, retry, refresh, setMe } = useHome(api, session, onSignOut);
  const resolvedHomeAura =
    load.kind === "ready" ? (load.home.personalAura ?? PRE_CONNECT_AURA) : null;

  useEffect(() => {
    if (resolvedHomeAura === null) return;
    setPersonalAura(resolvedHomeAura);
    if (persistAura) {
      saveCachedAura(session.userId, resolvedHomeAura);
    }
  }, [persistAura, resolvedHomeAura, session.userId, setPersonalAura]);
  const [pauseBusy, setPauseBusy] = useState(false);
  const [pauseError, setPauseError] = useState<string | null>(null);
  const pauseLockRef = useRef(false);

  const handlePauseChange = useCallback(
    (paused: boolean) => {
      if (pauseLockRef.current) return;
      pauseLockRef.current = true;
      setPauseBusy(true);
      setPauseError(null);
      void api
        .setMatchingPaused(session, paused)
        .then((nextMe) => {
          setMe(nextMe);
        })
        .catch((err: unknown) => {
          if (err instanceof HttpApiError && err.status === 401) {
            onSignOut();
            return;
          }
          setPauseError(
            paused
              ? "Couldn't pause matching right now. Please try again."
              : "Review your preferences below to confirm and resume matching.",
          );
        })
        .finally(() => {
          pauseLockRef.current = false;
          setPauseBusy(false);
        });
    },
    [api, onSignOut, session, setMe],
  );

  return (
    <View style={{ flex: 1, backgroundColor: palette.background }}>
      {load.kind === "ready" && load.degraded ? (
        <DegradedNetworkBar refreshing={load.refreshing} onRetry={refresh} />
      ) : null}
      <View style={{ flex: 1 }}>
        {load.kind === "loading" ? (
          <Screen withTabBar={false}>
            <View aria-busy style={{ gap: 28 }}>
              <AppText variant="footnote" color="textSecondary" live="polite" heading>
                {COMMON.loading}
              </AppText>
              <PageSkeleton />
            </View>
          </Screen>
        ) : load.kind === "failed" ? (
          <Screen withTabBar={false}>
            <AppText color="danger" live="assertive" heading>
              {COMMON.loadFailed}
            </AppText>
            <Button label={COMMON.retry} onPress={retry} />
          </Screen>
        ) : (
          <LivingCardScreen
            home={load.home}
            api={api}
            session={session}
            routeTab={tab}
            onRouteHandled={() => {
              onTab("ai");
            }}
            getNow={now}
            notificationStatus={notificationStatus}
            onOpenNotificationPrimer={onOpenNotificationPrimer}
            onEnableNotifications={onEnableNotifications}
            pauseBusy={pauseBusy}
            pauseError={pauseError}
            onPauseChange={handlePauseChange}
            onRefresh={refresh}
            onSignOut={onSignOut}
          />
        )}
      </View>
    </View>
  );
}

function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${JSON.stringify(value)}`);
}
