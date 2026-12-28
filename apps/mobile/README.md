# @serendipity/mobile

The Serendip mobile & web client: React Native + Expo SDK 58, styled with Apple Frosted Liquid Glass and the 9-band Curated Aura Engine (`@serendipity/ui`, light & dark schemes, starting in neutral Gallery Ivory `#faf8f5`).

## Commands

```bash
# Local development with on-device sandbox mock
npm run start --workspace @serendipity/mobile
EXPO_PUBLIC_MOCK_STATE=booked npm run start --workspace @serendipity/mobile

# Local development connected to services/api
EXPO_PUBLIC_API_URL=http://127.0.0.1:4000 npm run start --workspace @serendipity/mobile

# Production static web export (requires HTTPS API URL; mock fallback is disabled in production)
EXPO_PUBLIC_APP_ENV=production EXPO_PUBLIC_API_URL=https://api.meetserendip.com npm run export:web --workspace @serendipity/mobile

# Typecheck
npm run typecheck --workspace @serendipity/mobile
```

## Production Safety & Runtime Architecture

- **Environment Guard (`src/api/http.ts` & `index.ts`)**: `production` and `preview` builds strictly require an `https://` `EXPO_PUBLIC_API_URL`, reject `localhost` / private LAN / placeholder hosts, disable all sandbox payment/KYC shortcuts, and never fall back to `createMockApi`.
- **Resilient HTTP Client (`src/api/http.ts`)**: Hermes-compatible `AbortController` timeouts, automatic idempotent `GET` retries on transient network / `502`/`503`/`504` errors, single-flight `401` refresh-token rotation, and sanitized RFC 9457 error parsing.
- **Minimal Permissions & Persistent Session Storage (`app.json`, `src/platform/`)**: Zero microphone or speech-recognition permissions (`ACCESS_COARSE_LOCATION` only on Android with `RECORD_AUDIO` explicitly blocked; `NSLocationWhenInUseUsageDescription` only on iOS); cascading persistent session storage (`SecureKeyValueBackend` -> `localStorage` -> `sessionStorage` -> memory) with self-healing JSON validation and reactive shell sync.
- **Orb-Free 3-Stage Agent-First Shell (`src/screens/SignInScreen.tsx`, `src/screens/LivingCardScreen.tsx`)**: Locked single-viewport canvas with zero bottom tab bar and zero decorative 3D orbs — Stage 1 (`Let your AI introduce you.` / `Connect my AI` 1-line pairing + `Other ways to connect` for ChatGPT/Claude web JSON paste, 6-char claim code, or `+1`/`+86` phone login over neutral Gallery Ivory), Stage 2 (pure buttonless Personal Aura canvas: `Your AI is ready.` / `Go live your life. We'll take it from here.`), and Stage 3 (Editorial Date Card over a 64-pair harmonic Duo-Blend Aura with venue, shared meeting phrase, arrival tip, opener, and venue check-in -> 5-second post-date reflection -> double-blind mutual contact swap).
- **Accessibility & Source Rules (`src/a11y.test.tsx`, `src/source-rules.test.ts`)**: WCAG AA contrast verified across all 9 × 2 curated Aura themes and 64 harmonic duo-blends, dynamic type enabled without fixed heights around text, >= 44pt/48dp touch targets, 60fps reduced-motion degradation, and zero pre-reveal profile/photo fields.
