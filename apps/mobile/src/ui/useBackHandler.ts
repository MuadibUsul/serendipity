import { useEffect, useRef } from "react";
import { BackHandler, Platform } from "react-native";

/**
 * Intercepts Android hardware/gesture Back when `active` is true so open modal
 * sheets and sub-screens close cleanly instead of exiting the application.
 * Skipped on Web where Escape/backdrop handle dismissal and react-native-web's
 * BackHandler stub logs an unsupported error.
 */
export function useBackHandler(active: boolean, onBack: () => void): void {
  const callbackRef = useRef(onBack);
  useEffect(() => {
    callbackRef.current = onBack;
  }, [onBack]);

  useEffect(() => {
    if (!active || Platform.OS === "web") return;
    let subscription: { remove: () => void } | undefined;
    try {
      subscription = BackHandler.addEventListener("hardwareBackPress", () => {
        callbackRef.current();
        return true;
      });
    } catch {
      subscription = undefined;
    }
    return () => {
      subscription?.remove();
    };
  }, [active]);
}
