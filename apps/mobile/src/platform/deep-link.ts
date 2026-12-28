import { Linking } from "react-native";

import { TABS } from "../shell/state";
import type { Tab } from "../shell/state";

const ALLOWED_SCHEMES = new Set([
  "serendip:",
  "app.serendip.ios:",
  "app.serendip.android:",
  "https:",
  "http:",
]);

const ALLOWED_WEB_HOSTS = new Set([
  "meetserendip.com",
  "www.meetserendip.com",
  "localhost",
  "127.0.0.1",
]);

function asTab(segment: string | undefined): Tab | null {
  if (segment === undefined) return null;
  const clean = segment.trim().toLowerCase();
  return (TABS as readonly string[]).includes(clean) ? (clean as Tab) : null;
}

/**
 * Parses an incoming deep link or universal link (`serendip://dates`,
 * `serendip:///relationships`, `https://meetserendip.com/me`, etc.) into a shell
 * `Tab`, or `null` when unrecognized or malformed.
 */
export function parseDeepLinkTab(rawUrl: string | null | undefined): Tab | null {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (trimmed === "") return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  const protocol = parsed.protocol.toLowerCase();
  if (!ALLOWED_SCHEMES.has(protocol)) return null;

  if (protocol === "https:" || protocol === "http:") {
    if (!ALLOWED_WEB_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    const segments = parsed.pathname
      .split("/")
      .map((s) => s.trim())
      .filter((s) => s !== "");
    if (segments[0]?.toLowerCase() === "app") {
      return asTab(segments[1]);
    }
    return asTab(segments[0]);
  }

  // Custom scheme (`serendip://dates` puts `dates` in `hostname` or `pathname` depending on engine).
  const hostTab = asTab(parsed.hostname);
  if (hostTab !== null) return hostTab;

  const firstPathSegment = parsed.pathname
    .split("/")
    .map((s) => s.trim())
    .find((s) => s !== "");
  return asTab(firstPathSegment);
}

export interface DeepLinkSource {
  getInitialURL(): Promise<string | null>;
  subscribe(listener: (url: string) => void): () => void;
}

export const reactNativeDeepLinks: DeepLinkSource = {
  async getInitialURL() {
    try {
      return (await Linking.getInitialURL()) ?? null;
    } catch {
      return null;
    }
  },
  subscribe(listener) {
    let subscription: { remove: () => void } | undefined;
    try {
      subscription = Linking.addEventListener("url", (event) => {
        if (typeof event.url === "string" && event.url !== "") {
          listener(event.url);
        }
      });
    } catch {
      subscription = undefined;
    }
    return () => {
      subscription?.remove();
    };
  },
};

export function createFakeDeepLinks(initialUrl: string | null = null): DeepLinkSource & {
  readonly open: (url: string) => void;
} {
  const listeners = new Set<(url: string) => void>();
  return {
    getInitialURL: () => Promise.resolve(initialUrl),
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    open(url) {
      for (const listener of listeners) {
        listener(url);
      }
    },
  };
}
