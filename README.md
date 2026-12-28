# Serendip

An AI-native blind-date platform for adults 18+ launching in North America (`+1` US & Canada,
`USD` / `CAD`, with multi-market `+86` / `CNY` support). A 1-line AI-Agent connect command
(`/v1/agent/*` for Claude, ChatGPT, or OpenClaw) or a 2-minute Socratic voice conversation
onboards users with zero questionnaires, two scoped AI agents rehearse a 3-round counterfactual
60-minute micro-date without exposing private transcripts, and a single **One Living Card** guides
both participants to a platform-assigned verified public venue (`public_cafe`, `bookstore_cafe`,
`museum_cafe`, `hotel_lounge`) strictly within **`10:00–21:30` local safe hours** (zero midnight
dates, zero pre-date photo feeds or chat). Each person pays only their own individual ("AA") venue
share through a licensed payment provider and verifies arrival check-in before identities reveal in
person. Post-date micro-reflections update a sovereign 8D Bayesian Long-Term Memory vault (_Soul
Mirror_), discovering latent soulmates beyond superficial checklists ([ADR-0024](docs/adr/0024-byo-ai-sovereignty-and-safe-date-invariants.md), [ADR-0025](docs/adr/0025-latent-soulmate-engine-and-long-term-memory.md)).

This repository is the production engineering monorepo (Node.js `>=22.12`, TypeScript strict ESM,
React Native / Expo, Vite, Fastify / NestJS, PostgreSQL 17 + PostGIS + pgvector).

## Architecture & Monorepo Layout

```text
apps/
  mobile/          @serendipity/mobile — North America English-first React Native + Expo "One Living Card" client (Google Play .aab / iOS / Web)
  admin/           @serendipity/admin  — Vite + strict TypeScript English RBAC Operations Console (safe-hours/public-venue verification, USD/CAD/CNY)
website/           Public marketing landing page, Privacy Policy, Terms of Service, Support & Google Play Account Deletion (`/delete-account.html`)
services/
  api/             @serendipity/api    — Modular Fastify/NestJS business API (/v1/* including /v1/agent/*, /healthz, /readyz, /metrics)
  worker/          @serendipity/worker — Recall refresh, bilateral matching, A2A negotiation, expiry & settlement jobs
packages/
  domain/          Deterministic date state machine (22 states) & lifecycle primitives (zero I/O)
  consent/         Default-deny consent engine (`authorize()`) with full audit trail
  config/          Cross-environment & TLS fail-fast runtime configuration validator
  redact/          Structured log & audit metadata PII/secret redaction
  db/              PostgreSQL repositories, migration runner integration, seeds & DB test suites
  auth/            Keyed phone hashes, rate-limited SMS OTP challenges & rotating sessions
  identity/        18+ KYC verification attestations, fail-closed eligibility & signed webhooks
  profile/         Profile fact catalog, provenance & user-approved version lifecycle
  matching/        Bilateral hard filters, `[10:00, 21:30]` safe-time intersection, 4-component psychometric soulmate kernel, 8D Bayesian posterior memory & global optimal cohort solver
  a2a-protocol/    `a2a-match/0.1` closed-vocabulary negotiation & 3-round counterfactual 60-min micro-date rehearsal
  venues/          Partner venue commute & purpose-isolated dietary restriction filter
  invitations/     Allowlisted anonymous date invitations & accept/decline/expiry rules
  payments/        Licensed AA checkout provider contract, signed webhooks, idempotency & refund tiers
  feedback/        Independent private post-date feedback (mutual-yes reveal gate)
  relationships/   Post-date mutual chat, daily reveal cards & mutual contact swap
  safety/          High-risk & standard reports, automatic match holds, staff decisions & appeals
  privacy/         Self-service GDPR/CCPA JSON data export & account deletion lifecycle
  media/           Encrypted private media upload lifecycle & expiration cleanup
  vision/          Consent-gated optional visual feature extraction schema & OpenAI adapter
  ai-adapters/     Realtime voice & structured LLM interview extraction providers
  fixtures/        Deterministic fictional dataset generator (`buildDataset(seed)`)
  ui/              Shared design tokens & WCAG contrast verification
infra/
  docker/          Multi-stage linux/amd64 Dockerfiles, hardened Nginx configs, compose.dev.yml & compose.prod.yml
  environments/    Environment definitions (dev, test, staging, prod) & `.env.prod.example`
  migrations/      Reversible SQL migrations (`0001_foundation.sql` … `0022_agent_long_term_memory.sql`)
  monitoring/      Prometheus scrape config, alert rules & `promtool` unit tests
  postgres/        PostgreSQL 17 + PostGIS + pgvector setup helper (`install-ubuntu.sh`)
  scripts/         Local linux/amd64 image build/archive, zero-build remote deploy, <5s rollback & PG backup/restore scripts
tests/
  contracts/       External provider & API schema contract suites
  e2e/             End-to-end journey (OTP -> voice -> match -> invite -> AA pay -> check-in -> mutual chat -> privacy)
  payment-chaos/   Duplicate/out-of-order webhooks, partial/full refunds & idempotency tests
  security/        Privacy red-team, auth/IDOR, webhook tampering & PII redaction suites
docs/
  adr/             Architecture Decision Records (ADR-0001 … ADR-0025)
  runbooks/        Production Go-Live & Operations Runbook + Trust & Safety Emergency Runbook
  design-system.md Visual hierarchy, Liquid Glass tokens, copy budget & accessibility rules
  state-machines.md Generated lifecycle diagrams & database transition guards (`npm run docs:state-machines`)
```

## Local Development & Quality Gate

```bash
npm ci

# Full CI gate: formatting + ESLint (--max-warnings=0) + TypeScript strict typecheck + Vitest suites
npm run check

# Build all workspaces (services/api, services/worker, apps/admin)
npm run build

# Start local PostgreSQL 17 + PostGIS + pgvector in Docker and apply all migrations
npm run dev:up        # DATABASE_URL=postgresql://serendipity:serendipity@127.0.0.1:55432/serendipity_dev
npm run dev:down

# Run the API locally against the dev database (health, readiness, metrics on :4000)
APP_ENV=dev DATABASE_URL=postgresql://serendipity:serendipity@127.0.0.1:55432/serendipity_dev npm run dev:api

# Run Admin Ops Console locally (proxies /api/* -> http://127.0.0.1:4000 on :8083)
npm run dev --workspace @serendipity/admin

# Run PostgreSQL integration & lifecycle-guard suites
DATABASE_URL=postgresql://serendipity:serendipity@127.0.0.1:55432/serendipity_dev npm run test:db

# Verify Prometheus alert rules with promtool
npm run test:alerts

# Seed deterministic fictional data into an empty local dev database
DATABASE_URL=postgresql://serendipity:serendipity@127.0.0.1:55432/serendipity_dev npm run db:seed -- --seed 7
```

## Production Deployment (Zero Remote Compilation)

> **Critical VPS Rule (~4 GB Shared RAM):** Never execute `docker build`, `docker compose build`,
> `npm ci`, or `npm run build` on the production VPS. Always compile `linux/amd64` container images
> locally on a workstation or CI runner, export them with `docker save`, and load prebuilt images on
> the server.

```powershell
# 1. Build & archive all linux/amd64 production images locally (Windows PowerShell)
powershell -NoProfile -ExecutionPolicy Bypass -File infra/scripts/build-prod-images.ps1 -ImageTag v1.0.0
```

```bash
# Or on macOS / Linux workstation:
IMAGE_TAG=v1.0.0 bash infra/scripts/build-prod-images.sh

# 2. Copy prebuilt image bundle + compose & ops scripts to the VPS
scp infra/dist/serendipity-prod-v1.0.0-linux-amd64.tar.gz* \
    infra/docker/compose.prod.yml \
    infra/scripts/deploy-prebuilt-remote.sh \
    infra/scripts/rollback-prod.sh \
    infra/scripts/backup-postgres-prod.sh \
    infra/scripts/restore-postgres-prod.sh \
    deploy@<vps-host>:/opt/serendipity/

# 3. On the VPS (with .env.prod populated from infra/environments/.env.prod.example):
cd /opt/serendipity
bash ./backup-postgres-prod.sh
IMAGE_TAG=v1.0.0 bash ./deploy-prebuilt-remote.sh ./serendipity-prod-v1.0.0-linux-amd64.tar.gz

# Instant <5s zero-build rollback to snapshotted :prev images if ever needed:
# IMAGE_TAG=v1.0.0 bash ./rollback-prod.sh
```

See the full step-by-step checklist, required environment variables, health probes, and rollback
procedures in [`docs/runbooks/production-go-live.md`](docs/runbooks/production-go-live.md), Google
Play Store `.aab` release & Data Safety submission steps in
[`apps/mobile/GOOGLE_PLAY_LAUNCH.md`](apps/mobile/GOOGLE_PLAY_LAUNCH.md) (with mandatory public web
account deletion URL `https://meetserendip.com/delete-account.html` in
[`website/delete-account.html`](website/delete-account.html)), and iOS submission notes in
[`apps/mobile/APP_STORE_LAUNCH.md`](apps/mobile/APP_STORE_LAUNCH.md).

## Governance & References

Read [`CONTRIBUTING.md`](CONTRIBUTING.md) before making changes. Core architectural decisions live
in [`docs/adr/`](docs/adr/0001-monorepo-location-and-toolchain.md), state machine invariants in
[`docs/state-machines.md`](docs/state-machines.md), and safety escalation procedures in
[`docs/runbooks/safety-emergency.md`](docs/runbooks/safety-emergency.md).
