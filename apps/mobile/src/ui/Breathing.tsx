import { MOTION } from "@serendipity/ui";
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { AccessibilityInfo, Animated, Easing, Platform } from "react-native";

interface MediaQueryListLike {
  readonly matches: boolean;
  addEventListener?(type: "change", listener: (event: { readonly matches: boolean }) => void): void;
  removeEventListener?(
    type: "change",
    listener: (event: { readonly matches: boolean }) => void,
  ): void;
  addListener?(listener: (event: { readonly matches: boolean }) => void): void;
  removeListener?(listener: (event: { readonly matches: boolean }) => void): void;
}

function getWebReducedMotionQuery(): MediaQueryListLike | null {
  if (Platform.OS !== "web") return null;
  const win = globalThis as { matchMedia?: (query: string) => MediaQueryListLike };
  if (typeof win.matchMedia !== "function") return null;
  try {
    return win.matchMedia("(prefers-reduced-motion: reduce)");
  } catch {
    return null;
  }
}

/**
 * Whether the person asked the system for less motion (checking both native
 * `AccessibilityInfo.isReduceMotionEnabled` and web `prefers-reduced-motion`).
 * Until known, assumes `true` so motion never flashes before preference hydration.
 */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => {
    const mql = getWebReducedMotionQuery();
    return mql !== null ? mql.matches : true;
  });

  useEffect(() => {
    let live = true;
    const mql = getWebReducedMotionQuery();
    const onMediaChange = (event: { readonly matches: boolean }) => {
      if (live) setReduced(event.matches);
    };

    if (mql !== null) {
      if (typeof mql.addEventListener === "function") {
        mql.addEventListener("change", onMediaChange);
      } else if (typeof mql.addListener === "function") {
        mql.addListener(onMediaChange);
      }
    }

    AccessibilityInfo.isReduceMotionEnabled().then(
      (value) => {
        if (!live) return;
        const webPrefersReduced = getWebReducedMotionQuery()?.matches === true;
        setReduced(value || webPrefersReduced);
      },
      () => undefined,
    );

    let subscription: { remove: () => void } | undefined;
    try {
      subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", (value) => {
        if (live) {
          const webPrefersReduced = getWebReducedMotionQuery()?.matches === true;
          setReduced(value || webPrefersReduced);
        }
      });
    } catch {
      subscription = undefined;
    }

    return () => {
      live = false;
      subscription?.remove();
      if (mql !== null) {
        if (typeof mql.removeEventListener === "function") {
          mql.removeEventListener("change", onMediaChange);
        } else if (typeof mql.removeListener === "function") {
          mql.removeListener(onMediaChange);
        }
      }
    };
  }, []);

  return reduced;
}

/** A slow, calm swell, for the voice entry. Still when motion is reduced. */
export function Breathing({ children }: { readonly children: ReactNode }) {
  const reduced = useReducedMotion();
  const [progress] = useState(() => new Animated.Value(0));
  const scale = useMemo(
    () => progress.interpolate({ inputRange: [0, 1], outputRange: [1, MOTION.breatheScale] }),
    [progress],
  );
  useEffect(() => {
    if (reduced) {
      progress.setValue(0);
      return;
    }
    const half = MOTION.breatheMs / 2;
    const ease = Easing.inOut((t: number) => Easing.sin(t));
    const step = (toValue: number) =>
      Animated.timing(progress, {
        toValue,
        duration: half,
        easing: ease,
        useNativeDriver: Platform.OS !== "web",
      });
    const loop = Animated.loop(Animated.sequence([step(1), step(0)]));
    loop.start();
    return () => {
      loop.stop();
    };
  }, [reduced, progress]);
  return <Animated.View style={{ transform: [{ scale }] }}>{children}</Animated.View>;
}
