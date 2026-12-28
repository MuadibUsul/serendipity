export interface AdminRuntimeOverrides {
  readonly apiBaseUrl?: string;
  readonly publicWebsiteUrl?: string;
  readonly mobilePreviewUrl?: string;
  readonly regionLabel?: string;
  readonly appEnv?: "dev" | "staging" | "prod";
}

export interface AdminConfig {
  readonly apiBaseUrl: string;
  readonly publicWebsiteUrl: string | null;
  readonly mobilePreviewUrl: string | null;
  readonly regionLabel: string;
  readonly appEnv: "dev" | "staging" | "prod";
  readonly isLoopbackHost: boolean;
}

export type UrlValidationResult =
  | { readonly ok: true; readonly normalized: string }
  | { readonly ok: false; readonly reason: string };

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function isLoopbackHostname(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.trim().toLowerCase());
}

/**
 * Validates an API base URL against the console's own origin so production
 * HTTPS deployments never leak credentials over plaintext HTTP or probe the
 * operator's local loopback interface.
 */
export function validateApiBaseUrl(
  candidate: string,
  pageLocation: { readonly protocol: string; readonly hostname: string },
): UrlValidationResult {
  const trimmed = candidate.trim();
  if (trimmed === "") {
    return { ok: false, reason: "Enter a relative path (/api) or an HTTPS API origin." };
  }

  // Relative same-origin proxy path (e.g. `/api` -> Nginx reverse proxy to `api:4000`).
  if (trimmed.startsWith("/")) {
    if (trimmed.startsWith("//") || /\s/.test(trimmed)) {
      return {
        ok: false,
        reason: "Relative API path must start with a single '/' without spaces.",
      };
    }
    const normalized = trimmed.replace(/\/+$/, "");
    return { ok: true, normalized: normalized === "" ? "/api" : normalized };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: "API Base URL must be '/api' or a valid http(s) URL." };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, reason: "Only https:// (or loopback http:// in local dev) is permitted." };
  }

  if (parsed.username !== "" || parsed.password !== "") {
    return { ok: false, reason: "Credentials must not be embedded in the API URL." };
  }

  const pageIsLoopback = isLoopbackHostname(pageLocation.hostname);
  const targetIsLoopback = isLoopbackHostname(parsed.hostname);

  if (!pageIsLoopback && targetIsLoopback) {
    return {
      ok: false,
      reason: "Loopback API URLs (localhost / 127.0.0.1) are blocked on deployed origins.",
    };
  }

  if (pageLocation.protocol === "https:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      reason: "Plaintext http:// API URLs are blocked when the console runs over HTTPS.",
    };
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  return { ok: true, normalized: `${parsed.origin}${cleanPath}` };
}

export function sanitizeExternalLink(
  rawUrl: string | undefined,
  pageLocation: { readonly protocol: string; readonly hostname: string },
): string | null {
  if (rawUrl === undefined || rawUrl.trim() === "") return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  const pageIsLoopback = isLoopbackHostname(pageLocation.hostname);
  const targetIsLoopback = isLoopbackHostname(parsed.hostname);
  if (!pageIsLoopback && targetIsLoopback) return null;
  if (parsed.protocol !== "https:" && !(pageIsLoopback && parsed.protocol === "http:")) {
    return null;
  }
  return parsed.href;
}

function parseAppEnv(raw: string | undefined, isLoopbackHost: boolean): "dev" | "staging" | "prod" {
  if (raw === "dev" || raw === "staging" || raw === "prod") return raw;
  return isLoopbackHost ? "dev" : "prod";
}

export function resolveAdminConfig(
  envSource: Readonly<Record<string, string | undefined>>,
  pageLocation: { readonly protocol: string; readonly hostname: string },
  runtimeOverrides?: AdminRuntimeOverrides,
): AdminConfig {
  const isLoopbackHost = isLoopbackHostname(pageLocation.hostname);
  const appEnv = runtimeOverrides?.appEnv ?? parseAppEnv(envSource["VITE_APP_ENV"], isLoopbackHost);

  const rawApiBase = runtimeOverrides?.apiBaseUrl ?? envSource["VITE_API_BASE_URL"] ?? "/api";
  const validatedApi = validateApiBaseUrl(rawApiBase, pageLocation);
  const apiBaseUrl = validatedApi.ok ? validatedApi.normalized : "/api";

  const publicWebsiteUrl = sanitizeExternalLink(
    runtimeOverrides?.publicWebsiteUrl ?? envSource["VITE_PUBLIC_WEB_URL"],
    pageLocation,
  );
  const mobilePreviewUrl = sanitizeExternalLink(
    runtimeOverrides?.mobilePreviewUrl ?? envSource["VITE_MOBILE_PREVIEW_URL"],
    pageLocation,
  );

  const rawRegion =
    runtimeOverrides?.regionLabel ??
    envSource["VITE_REGION_LABEL"] ??
    "US · San Francisco Bay Area";
  const regionLabel = rawRegion.trim() !== "" ? rawRegion.trim() : "US · San Francisco Bay Area";

  return {
    apiBaseUrl,
    publicWebsiteUrl,
    mobilePreviewUrl,
    regionLabel,
    appEnv,
    isLoopbackHost,
  };
}
