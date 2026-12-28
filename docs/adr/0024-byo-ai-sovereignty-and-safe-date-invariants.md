# ADR-0024: One-way BYO-AI portrait sovereignty, hard 10:00–21:30 safe-venue invariants, and One Living Card UX

- Status: accepted
- Date: 2026-12-22
- Inputs: ARCH-001 §3, §8, §11; [ADR-0007](0007-profile-facts-and-versions.md); [ADR-0009](0009-bilateral-eligibility-and-hard-filters.md); [ADR-0015](0015-a2a-protocol.md); [ADR-0022](0022-reports-and-bans.md)

## Context

Users increasingly hold rich self-knowledge in personal AI assistants (ChatGPT, Claude), while blank
cold-start onboarding interviews add friction. At the same time, two structural risks must be
prevented by architecture rather than policy reminders:

1. **Data-moat & privacy leakage:** If external LLMs ever received ongoing relationship outcomes or
   if raw external transcripts entered our database unsanitized, Serendipity would both ingest
   unconsented PII and forfeit its proprietary empirical advantage.
2. **Physical safety & UI cognitive load:** Late-night or private-location meetings create
   unacceptable physical-safety risk for blind dates, and a four-tab social-app shell contradicts an
   AI-arranged, single-intent experience.

## Decision

### 1. One-Way Sanitized BYO-AI Bootstrap + Sovereign Empirical Chemistry Graph

- **Zero-PII prompt export (`GET /v1/interview/import-prompt`):** Serves a versioned bilingual
  (`zh` / `en`) prompt instructing the user's personal ChatGPT or Claude to output **only** an
  allowlisted JSON portrait of dating preferences and traits while omitting names, employers, phone
  numbers, addresses, and raw chat history.
- **Draft-only sanitized ingestion (`POST /v1/interview/import-external`):** Parses JSON, fenced
  markdown blocks, or prose fallback through `sanitizeProposals`, strips unknown keys and residual
  PII via `@serendipity/redact`, gates `date.dietary_restrictions` on explicit purpose consent, and
  stages facts strictly into an **unapproved draft** (`provenance: "explicit"`). Nothing enters
  candidate recall until the user explicitly reviews and approves the draft.
- **Sovereign empirical moat (`feedback.chemistry_recorded`):** Post-date attendance, bilateral
  check-in reliability, and independent mutual-yes chemistry signals (`POST /v1/dates/:id/feedback`)
  are recorded and fed back into candidate exposure and ranking calibration (`pgMatchingStore`)
  exclusively inside Serendipity's database—never exported back to external AI providers.

### 2. Hard `10:00–21:30` Safe-Time & Verified Public-Venue Invariant

- **Domain & worker intersection (`@serendipity/matching`, `@serendipity/worker`):** Every user
  availability window is intersected with `[10:00, 21:30]` local time (`SAFE_DATE_START_MIN = 600`,
  `SAFE_DATE_LATEST_START_MIN = 1200` [20:00], `SAFE_DATE_END_MAX_MIN = 1290` [21:30], default
  duration `60` minutes). Availability restricted to `21:30–10:00` (late night / early morning)
  produces zero shared minutes and **never** schedules a date.
- **Database CHECK enforcement (`infra/migrations/0021_safe_public_venues.sql`):** `app.venues`
  enforces `is_public_space = true`, `category IN ('public_cafe', 'bookstore_cafe', 'museum_cafe',
'hotel_lounge')`, `safe_start_minute >= 600 AND safe_start_minute <= 1200`, and
  `safe_end_minute <= 1290` at the PostgreSQL catalog layer. User-entered private addresses do not
  exist in the schema or API.
- **Operational visibility:** `/v1/home`, `/v1/dates/:id`, `/v1/admin/dates`, and `/v1/admin/venues`
  expose `is_public_space`, `venue_category`, `safe_hours_verified`, and bilateral `match_reasons`,
  which `@serendipity/admin` surfaces directly in the Dates and Partner Venues monitors.

### 3. Radical Minimalist "One Living Card" Shell & Dual-Market (`+1`/`+86`, `USD`/`CAD`/`CNY`) Readiness

- **One Living Card (`@serendipity/mobile`):** Replaces the four-tab bottom navigation bar with a
  single living card viewport morphing across four lifecycle stages (_Bootstrap -> Seeking ->
  Date Card -> Post-Date Mutual Connection_), with a single top-right Settings & Safety drawer for
  preferences, safety reports, data export, and App Store 5.1.1(v) account deletion.
- **North America & China dual readiness:** `@serendipity/auth` accepts both mainland China (`+86`)
  and North America NANP (`+1`) E.164 numbers; `@serendipity/profile`, `app.venues`, and
  `@serendipity/admin` support `CNY`, `USD`, and `CAD` budgets/packages alongside North American
  (`US_NYC`, `US_SF`, `US_LA`, `US_SEA`, `US_BOS`, `CA_TOR`, `CA_VAN`) and Chinese metro regions.

## Consequences

- External AI assistants accelerate cold-start onboarding to under 10 seconds without gaining read
  access to Serendipity's bilateral matching graph or offline chemistry outcomes.
- Midnight/early-morning dates and non-public venues are unrepresentable across both domain matching
  and PostgreSQL constraints.
