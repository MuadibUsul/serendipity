/**
 * Where the person is in the app shell, as a pure reducer: signed out, the
 * notification explainer once after signing in (or when explicitly opened),
 * then the four pages (PRD-001 §3.1). Screens only send events; they never
 * decide the flow.
 */
import type { NotificationStatus } from "../platform/notifications";

export const TABS = ["ai", "dates", "relationships", "me"] as const;
export type Tab = (typeof TABS)[number];

export interface Session {
  /** Opaque user id from the backend. */
  readonly userId: string;
  /** The API session (ser-p01-10); absent against the mock. Kept in memory only, for now. */
  readonly tokens?: { readonly accessToken: string; readonly refreshToken: string };
}

export type ShellState =
  | { readonly phase: "signed_out"; readonly pendingTab?: Tab }
  | {
      readonly phase: "notification_primer";
      readonly session: Session;
      readonly pendingTab?: Tab;
    }
  | { readonly phase: "main"; readonly session: Session; readonly tab: Tab };

export type ShellEvent =
  | {
      readonly type: "signed_in";
      readonly session: Session;
      /** The permission as it stands when the person signs in. */
      readonly notifications: NotificationStatus;
    }
  /** The person answered the explainer: allowed, refused or "later". */
  | { readonly type: "notifications_decided" }
  /** Explicitly opens the notification explainer from main while undetermined. */
  | { readonly type: "open_notification_primer" }
  | { readonly type: "tab_selected"; readonly tab: Tab }
  /** Deep link or push notification tap targeting a specific tab. */
  | { readonly type: "deep_link_received"; readonly tab: Tab }
  /** Background refresh rotated tokens for the active user session. */
  | { readonly type: "session_refreshed"; readonly session: Session }
  | { readonly type: "signed_out" };

export const INITIAL: ShellState = { phase: "signed_out" };

/** The next state; an event that does not fit the current state changes nothing. */
export function reduce(state: ShellState, event: ShellEvent): ShellState {
  switch (event.type) {
    case "signed_in": {
      if (state.phase !== "signed_out") return state;
      const targetTab = state.pendingTab ?? "ai";
      // Ask only while the system would still show its prompt.
      if (event.notifications === "undetermined") {
        return state.pendingTab === undefined
          ? { phase: "notification_primer", session: event.session }
          : {
              phase: "notification_primer",
              session: event.session,
              pendingTab: state.pendingTab,
            };
      }
      return { phase: "main", session: event.session, tab: targetTab };
    }
    case "notifications_decided":
      return state.phase === "notification_primer"
        ? { phase: "main", session: state.session, tab: state.pendingTab ?? "ai" }
        : state;
    case "open_notification_primer":
      return state.phase === "main"
        ? {
            phase: "notification_primer",
            session: state.session,
            pendingTab: state.tab,
          }
        : state;
    case "tab_selected":
      return state.phase === "main" && state.tab !== event.tab
        ? { ...state, tab: event.tab }
        : state;
    case "deep_link_received":
      if (state.phase === "main") {
        return state.tab !== event.tab ? { ...state, tab: event.tab } : state;
      }
      return state.pendingTab === event.tab ? state : { ...state, pendingTab: event.tab };
    case "session_refreshed":
      if (state.phase === "signed_out" || state.session.userId !== event.session.userId) {
        return state;
      }
      if (
        state.session.tokens?.accessToken === event.session.tokens?.accessToken &&
        state.session.tokens?.refreshToken === event.session.tokens?.refreshToken
      ) {
        return state;
      }
      return { ...state, session: event.session };
    case "signed_out":
      return state.phase === "signed_out" && state.pendingTab === undefined ? state : INITIAL;
    default:
      return assertNever(event);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unexpected shell event: ${JSON.stringify(value)}`);
}
