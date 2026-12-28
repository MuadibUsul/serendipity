// Build-time variables Expo inlines. They must be read as
// `process.env.EXPO_PUBLIC_…` (dot access) for the inlining to work.
declare const __DEV__: boolean | undefined;

declare namespace NodeJS {
  interface ProcessEnv {
    /** Explicit build target: development | preview | staging | testflight | production. */
    readonly EXPO_PUBLIC_APP_ENV?: string;
    /** The mock account state to start in (development or explicit TestFlight demo only): new | matching | booked | in_relationship. */
    readonly EXPO_PUBLIC_MOCK_STATE?: string;
    /** Milliseconds the mock waits before each answer, to see loading states (development or explicit TestFlight demo only). */
    readonly EXPO_PUBLIC_MOCK_LATENCY_MS?: string;
    /** The API base URL (production: https://api.meetserendip.com; dev: http://127.0.0.1:4000). */
    readonly EXPO_PUBLIC_API_URL?: string;
    /** Opt-in flag ("true") allowing sandbox payment/KYC completion shortcuts in non-production builds. */
    readonly EXPO_PUBLIC_ALLOW_SANDBOX?: string;
    /** Opt-in flag ("true") allowing standalone on-device interactive demo in testflight builds before a live HTTPS API URL is configured. Forbidden in production. */
    readonly EXPO_PUBLIC_TESTFLIGHT_DEMO?: string;
    /** Opt-in flag ("true") re-enabling the dormant phone/SMS sign-in entry (hidden by default in v1 passwordless AI launch). */
    readonly EXPO_PUBLIC_ENABLE_PHONE_AUTH?: string;
  }
}
