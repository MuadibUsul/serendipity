# Serendip Design System — Soft Future / Minimal Edition

## Design Position

**The experience should feel almost wordless.** The app does not need to keep telling people that it is private, different, thoughtful, or safe. Those are design responsibilities delivered by the service and evidenced at the relevant moment, not slogans repeated on every screen.

The mood combines pastel ambient light fields behind a limited number of translucent navigational and content planes (`@serendipity/ui` tokens and `apps/mobile/src/ui` primitives).

## Copy Budget

- Exactly one dominant idea per main screen.
- One primary action per screen; short verbs or specific objects, no explanation in the CTA.
- Avoid numbered scene labels, defensive slogans, reassurance lines, redundant captions, and tutorial-like filler.
- Keep necessary facts (date/time/venue, financial terms when payments are enabled, age and safety information at actual verification/consent steps) at the point where the user acts. Progressive disclosure never hides obligations.
- When a control changes, show a concise state (`On / Paused`, `Accepted`, `Finish`).
- Accessible names are always present even when the visible UI omits extra labels.

## Visual Hierarchy

1. **Ambient surface** — blush-white `#FFF7F8`; gentle light fields in peach, pink, mint, lavender, powder blue.
2. **Meaningful sculptural element** — single light orb on the AI screen, two overlapping translucent forms in Connections, luminous sphere on Welcome.
3. **One translucent content object** — date invitation or personal settings; `rgba(255, 255, 255, 0.40–0.55)` with `backdrop-filter: blur(28–32px) saturate(175–190%)`.
4. **Floating navigation** — a single high-clarity glass tray; selected element receives a white inset.
5. **Ink primary action** — `#1D1B23`; coral `#FF6B81` remains an atmospheric accent, not a body-text color.

Strong text: `#1C1A24`. Muted interface text: `#746975` on bright fields. Respect WCAG contrast checks enforced in `packages/ui/src/tokens.test.ts` and adaptable text sizes in native implementation.

## Spatial Rules & Touch Targets

- Top brand/navigation stays quiet and consistent.
- Main headline uses two short lines at most.
- Orb forms occupy roughly 35–45% of the visible phone area.
- Keep one-button clear space above the bottom glass tab bar; never cover primary CTAs with navigation.
- Interactive controls remain at least `44 × 44 pt` (`48 dp` target on Android).

## Motion & Accessibility

- Slow, low-amplitude orbital breathing and light shimmer.
- Do not simulate an active recording indicator unless the microphone is genuinely live.
- `prefers-reduced-motion` / OS reduced-motion preference disables decorative transitions.
- Motion communicates state, never reward loops or artificial urgency.
