# docs/

The upstream product specifications live in the Veynod workspace (`serendipity` namespace) and
remain the product source of truth:

| Document                | Veynod address                    |
| ----------------------- | --------------------------------- |
| PRD — 完整产品设计      | `doc://product-prd`               |
| ARCH-001 — 技术架构设计 | `doc://technical-architecture`    |
| PLAN-001 — 工程实施方案 | `doc://engineering-delivery-plan` |

This directory holds the engineering documentation maintained alongside the codebase:

- `adr/` — Architecture Decision Records ([ADR-0001](adr/0001-monorepo-location-and-toolchain.md) toolchain, [ADR-0002](adr/0002-dedicated-repository.md) repository isolation, [ADR-0003](adr/0003-database-schema-and-migrations.md) database schema & reversible migrations, [ADR-0004](adr/0004-environments-and-configuration.md) environment isolation & fail-fast config, [ADR-0005](adr/0005-api-service-skeleton.md) API service skeleton & probes, [ADR-0006](adr/0006-audit-tracing-redaction-and-alerts.md) audit trail, tracing, redaction & alerts, [ADR-0007](adr/0007-profile-facts-and-versions.md) profile facts & versions, [ADR-0008](adr/0008-identity-and-age-verification.md) 18+ identity & age verification, [ADR-0009](adr/0009-bilateral-eligibility-and-hard-filters.md) bilateral eligibility & hard filters, [ADR-0010](adr/0010-mobile-shell.md) mobile app shell, [ADR-0011](adr/0011-anonymous-invitations.md) anonymous date invitations, [ADR-0012](adr/0012-candidate-recall.md) candidate recall, [ADR-0013](adr/0013-sign-in.md) phone OTP sign-in & rotating sessions, [ADR-0014](adr/0014-ranking-baseline.md) ranking baseline, [ADR-0015](adr/0015-a2a-protocol.md) `a2a-match` protocol, [ADR-0016](adr/0016-food-taste-and-dietary-restrictions.md) food taste & isolated dietary restrictions, [ADR-0017](adr/0017-soft-distance.md) soft distance scoring, [ADR-0018](adr/0018-pause-and-resume.md) account pause & resume, [ADR-0019](adr/0019-private-feedback.md) private post-date feedback, [ADR-0020](adr/0020-mutual-chat.md) mutual chat, [ADR-0021](adr/0021-one-card-a-day.md) daily reveal cards, [ADR-0022](adr/0022-reports-and-bans.md) safety reports, holds & appeals, [ADR-0024](adr/0024-byo-ai-sovereignty-and-safe-date-invariants.md) one-way BYO-AI portrait sovereignty, hard `10:00–21:30` safe-venue invariants & One Living Card UX, [ADR-0025](adr/0025-latent-soulmate-engine-and-long-term-memory.md) 5-layer latent soulmate engine, 3-tier Bayesian long-term memory & 3-round A2A date rehearsal).
- [`state-machines.md`](state-machines.md) — every status lifecycle, allowed transitions, and database trigger guards (generated section synced via `npm run docs:state-machines`).
- [`design-system.md`](design-system.md) — Soft Future / Liquid Glass visual hierarchy, copy budget, touch targets, and reduced-motion accessibility specifications.
- `runbooks/` — production operational & incident runbooks:
  - [`runbooks/production-go-live.md`](runbooks/production-go-live.md) — required production environment variables, local `linux/amd64` Docker build & packaging, zero-build 4 GB VPS deployment, database migrations, health verification, and rollback procedures.
  - [`runbooks/safety-emergency.md`](runbooks/safety-emergency.md) — live date safety emergencies, P0 high-risk moderation queue (< 2h SLA), account suspension, and independent 7-day appeal workflow.
