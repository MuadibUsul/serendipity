/**
 * Notification permission, behind an interface so the shell can be tested
 * without a device. Any failure reads as `unavailable`: the app carries on
 * without notifications, it never blocks on them.
 */
export type NotificationStatus =
  /** Never asked: the system prompt can still be shown. */
  | "undetermined"
  | "granted"
  /** Refused; only the system settings can change it now. */
  | "denied"
  /** Not supported here, or the check failed. */
  | "unavailable";

export interface NotificationPermissions {
  status(): Promise<NotificationStatus>;
  /** Shows the system prompt when it still can; otherwise reports the status. */
  request(): Promise<NotificationStatus>;
  /** Resolves the device push token when available and granted, or `null`. */
  pushToken?(): Promise<string | null>;
  /** Subscribes to user taps on push notifications, emitting a target deep-link URL. */
  subscribeTap?(listener: (url: string) => void): () => void;
}

/** The fields of an Expo permission response this app reads. */
export interface PermissionResponseLike {
  readonly granted: boolean;
  readonly canAskAgain: boolean;
  readonly status: string;
}

export function statusFrom(response: PermissionResponseLike): NotificationStatus {
  if (response.granted) return "granted";
  if (response.status === "undetermined" && response.canAskAgain) return "undetermined";
  return "denied";
}

/** Runs a permission call, turning any error into `unavailable`. */
export async function safely(
  call: () => Promise<PermissionResponseLike>,
): Promise<NotificationStatus> {
  try {
    return statusFrom(await call());
  } catch {
    return "unavailable";
  }
}

/** Extracts a privacy-safe target deep link from a push notification payload. */
export function urlFromNotificationData(data: unknown): string {
  if (typeof data === "object" && data !== null && !Array.isArray(data)) {
    const rec = data as Record<string, unknown>;
    if (typeof rec["url"] === "string" && rec["url"].trim() !== "") {
      return rec["url"].trim();
    }
    if (typeof rec["tab"] === "string" && rec["tab"].trim() !== "") {
      return `serendip://${rec["tab"].trim().toLowerCase()}`;
    }
  }
  return "serendip://dates";
}

/** A permission store for tests and previews: answers the prompt with `answer`. */
export function createFakePermissions(
  initial: NotificationStatus,
  answer: "granted" | "denied" = "granted",
): NotificationPermissions & {
  readonly requests: () => number;
  readonly simulateTap: (url: string) => void;
} {
  let current = initial;
  let requests = 0;
  const tapListeners = new Set<(url: string) => void>();
  return {
    status: () => Promise.resolve(current),
    request: () => {
      requests += 1;
      if (current === "undetermined") current = answer;
      return Promise.resolve(current);
    },
    subscribeTap(listener) {
      tapListeners.add(listener);
      return () => {
        tapListeners.delete(listener);
      };
    },
    requests: () => requests,
    simulateTap(url) {
      for (const listener of tapListeners) {
        listener(url);
      }
    },
  };
}
