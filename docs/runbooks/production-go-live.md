# Runbook: Production Go-Live, Deployment & Rollback

Owner: Platform & Release Engineering. Applies to: Production (`APP_ENV=prod`) on shared ~4 GB RAM Linux VPS.
Related: [ADR-0003](../adr/0003-database-schema-and-migrations.md), [ADR-0004](../adr/0004-environments-and-configuration.md), [ADR-0005](../adr/0005-api-service-skeleton.md), [ADR-0006](../adr/0006-audit-tracing-redaction-and-alerts.md), [`safety-emergency.md`](safety-emergency.md).

---

## 0. Mandatory Deployment Invariant (4 GB Shared VPS)

The production Linux VPS (~4 GB RAM) hosts multiple live services. High-memory build steps (`tsc`, `vite build`, `esbuild`, `npm ci`, or `docker build`) on the remote host can trigger Linux OOM kills across neighboring containers.

- **NEVER** run `docker build`, `docker compose build`, `npm ci`, `npm run build`, or `next build` on the production VPS.
- **`infra/docker/compose.prod.yml` contains zero `build:` directives** and `infra/scripts/deploy-prebuilt-remote.sh` aborts immediately if any `build:` directive or unreplaced `CHANGE_ME_` secret placeholder is detected.
- **ALWAYS** build `linux/amd64` images locally on a developer workstation or CI runner, export them via `docker save` (or push to a private registry), and load finished images on the VPS with `docker load` + `docker compose up -d --no-build`.

### Runtime Memory Budget (`compose.prod.yml`)

| Container    | Image                            | Hard `mem_limit` | Node / Engine Tuning                                    | Host Port Binding (Loopback Only) |
| ------------ | -------------------------------- | ---------------- | ------------------------------------------------------- | --------------------------------- |
| `postgres`   | `serendipity-postgres:17`        | `640m`           | `shared_buffers=256MB`, `work_mem=4MB`, `max_conn=40`   | _None_ (`db_internal` airgapped)  |
| `api`        | `serendipity-api:<tag>`          | `512m`           | `--max-old-space-size=384`, `DB_POOL_MAX=8`             | `127.0.0.1:4000 -> 4000`          |
| `worker`     | `serendipity-worker:<tag>`       | `320m`           | `--max-old-space-size=224`, pool `<= 5`                 | _None_                            |
| `admin`      | `serendipity-admin:<tag>`        | `64m`            | Unprivileged `nginx:1.27-alpine`, proxies `/api/*`      | `127.0.0.1:8083 -> 8080`          |
| `website`    | `serendipity-website:<tag>`      | `64m`            | Unprivileged `nginx:1.27-alpine` (`web_public` network) | `127.0.0.1:8082 -> 8080`          |
| `migrate`    | `serendipity-migrate:<tag>`      | `256m`           | One-shot (`--profile ops`), `--max-old-space-size=192`  | _None_                            |
| `prometheus` | `prom/prometheus:v3.15.1` (opt.) | `192m`           | `--profile monitoring`, 7d / 512 MB TSDB retention      | `127.0.0.1:9090 -> 9090`          |

Steady-state footprint for `postgres + api + worker + admin + website` stays under **~1.6 GB hard ceiling** (~650–900 MB typical RSS).

---

## 1. Pre-Release Quality Gate (Local / CI)

Run from the repository root before building release images:

```bash
npm ci
npm run check          # prettier --check + eslint --max-warnings=0 + tsc + vitest
npm run build          # compiles services/api, services/worker, and apps/admin/dist
npm run test:alerts    # validates infra/monitoring/alerts.yml via promtool
```

If any migration (`infra/migrations/*.sql`) or lifecycle (`packages/*/src/lifecycle.ts`) changed:

```bash
npm run docs:state-machines
DATABASE_URL=postgresql://serendipity:serendipity@127.0.0.1:55432/serendipity_dev npm run test:db
```

---

## 2. Production Environment Configuration (`.env.prod`)

Copy [`infra/environments/.env.prod.example`](../../infra/environments/.env.prod.example) to `/opt/serendipity/.env.prod` on the VPS (`chmod 0600 .env.prod`). `@serendipity/config` and `services/api` enforce fail-fast startup validation—any missing secret, non-TLS DB URL, dev secret reuse, or mock provider causes immediate exit before binding HTTP ports.

### Required Variables Checklist

| VariableGroup             | Variables                                                                                                                                                       | Production Fail-Fast Rules                                                                                                                                                                                                                                                         |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Environment & Process** | `APP_ENV=prod`, `LOG_LEVEL=info`, `HOST=0.0.0.0`, `PORT=4000`, `SHUTDOWN_DELAY_MS=10000`                                                                        | `LOG_LEVEL=debug` is rejected in `prod`.                                                                                                                                                                                                                                           |
| **Database & TLS**        | `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB=serendipity_prod`, `APP_DB_USER`, `APP_DB_PASSWORD`, `DATABASE_URL`, `MIGRATE_DATABASE_URL`, `DB_POOL_MAX=8` | DB name **must** be `serendipity_prod`; host **must not** be `localhost`, `127.0.0.1`, `postgres`, or contain `dev`/`test`/`staging` (use `db.serendipity.internal` or managed RDS hostname); `sslmode=require` or `verify-full` is mandatory; password must not be `serendipity`. |
| **Secret Store & Auth**   | `SECRET_STORE`, `AUTH_SECRET`, `CORS_ORIGINS`, `TRUST_PROXY`, `BODY_LIMIT_BYTES=262144`, `RATE_LIMIT_MAX=120`, `RATE_LIMIT_WINDOW_MS=60000`                     | `SECRET_STORE` must reference `prod` (not `env://`); `AUTH_SECRET` must be `>= 32` CSPRNG bytes (`openssl rand -hex 32`); `CORS_ORIGINS` must list explicit `https://` origins (wildcard `*` rejected).                                                                            |
| **Staff Admin RBAC**      | `ADMIN_USER_IDS` (optional comma-separated UUIDs), `ADMIN_OPERATOR_TOKENS` (optional comma-separated tokens)                                                    | Fail-closed `/v1/admin/*`: regular C-end users receive `403 forbidden`. In `staging`/`prod`, each `ADMIN_OPERATOR_TOKENS` entry must be `>= 32` bytes (`[A-Za-z0-9._~+-]{32,200}`) and never equal `DEV_AUTH_SECRET`, verified via `timingSafeEqual`.                              |
| **SMS OTP Provider**      | `SMS_PROVIDER_NAME`, `SMS_PROVIDER_URL`, `SMS_PROVIDER_KEY`                                                                                                     | Required in `prod`; `https://` non-local URL; mock/fake names rejected.                                                                                                                                                                                                            |
| **18+ KYC Identity**      | `IDENTITY_PROVIDER_NAME`, `IDENTITY_PROVIDER_URL`, `IDENTITY_PROVIDER_KEY`, `IDENTITY_WEBHOOK_SECRET`                                                           | Required in `prod`; `https://` URL; `IDENTITY_WEBHOOK_SECRET >= 12` bytes for HMAC callback verification.                                                                                                                                                                          |
| **AA Venue Payments**     | `PAYMENT_PROVIDER_NAME`, `PAYMENT_PROVIDER_URL`, `PAYMENT_PROVIDER_KEY`, `PAYMENT_WEBHOOK_SECRET`                                                               | Required whenever `FEATURE_PAID_BOOKING=true`; `https://` URL; `PAYMENT_WEBHOOK_SECRET >= 12` bytes; `/v1/dates/:id/payment/sandbox/pay` returns `404` in `prod`.                                                                                                                  |
| **AI Voice & Interview**  | `AI_API_BASE_URL`, `AI_API_KEY`, `AI_MODEL`                                                                                                                     | Required in `prod` (`https://` endpoint); local fallback interviewer is disabled in `prod`.                                                                                                                                                                                        |
| **Privacy-Safe Push**     | `PUSH_WEBHOOK_URL`, `PUSH_WEBHOOK_KEY`                                                                                                                          | Optional (set both or neither); `https://` non-local endpoint in `prod`; delivers lock-screen-safe generic notifications with zero partner/venue PII.                                                                                                                              |
| **Feature Switches**      | `FEATURE_A2A_NEGOTIATION`, `FEATURE_PAID_BOOKING`, `FEATURE_LIVE_CHAT`, `FEATURE_VISUAL_MATCHING`                                                               | Explicit `"true"` or `"false"`. When `FEATURE_VISUAL_MATCHING=true`, also configure `MEDIA_BUCKET`, `MEDIA_KMS_KEY_ID`, and `AWS_*` credentials.                                                                                                                                   |

### Public Website Store URLs & Google Play Account Deletion URL (`website/`)

- Before building `serendipity-website:<tag>`, set verified HTTPS store links in [`website/site-config.js`](../../website/site-config.js) (`play.google.com`, `apps.apple.com`, or `testflight.apple.com` only). Leave empty (`""`) during phased invitation rollout to render honest "Rolling out" controls.
- **Google Play Console -> Data Safety -> Account Deletion URL:** Enter `https://meetserendip.com/delete-account.html` (served from [`website/delete-account.html`](../../website/delete-account.html)). See [`apps/mobile/GOOGLE_PLAY_LAUNCH.md`](../../apps/mobile/GOOGLE_PLAY_LAUNCH.md) for the complete `.aab` EAS build, Data Safety questionnaire, and Play Console submission checklist.

---

## 3. Build `linux/amd64` Images Locally & Upload

### From Windows PowerShell Workstation

```powershell
powershell -NoProfile -ExecutionPolicy Bypass `
  -File infra/scripts/build-prod-images.ps1 `
  -ImageTag v1.0.0
```

### From macOS / Linux Workstation or CI Runner

```bash
IMAGE_TAG=v1.0.0 bash infra/scripts/build-prod-images.sh
```

Both scripts build and verify `linux/amd64` architecture for:

1. `serendipity-postgres:17`
2. `serendipity-migrate:<tag>`
3. `serendipity-api:<tag>`
4. `serendipity-worker:<tag>`
5. `serendipity-admin:<tag>`
6. `serendipity-website:<tag>`

and write `infra/dist/serendipity-prod-<tag>-linux-amd64.tar.gz` plus its `.sha256` checksum.

Upload the prebuilt bundle and deployment files to the VPS:

```bash
scp infra/dist/serendipity-prod-v1.0.0-linux-amd64.tar.gz \
    infra/dist/serendipity-prod-v1.0.0-linux-amd64.tar.gz.sha256 \
    infra/docker/compose.prod.yml \
    infra/scripts/deploy-prebuilt-remote.sh \
    infra/scripts/rollback-prod.sh \
    infra/scripts/backup-postgres-prod.sh \
    infra/scripts/restore-postgres-prod.sh \
    deploy@<vps-host>:/opt/serendipity/
```

---

## 4. Execute Zero-Build Rollout & Database Migration on VPS

SSH into the VPS and run `deploy-prebuilt-remote.sh`:

```bash
cd /opt/serendipity
IMAGE_TAG=v1.0.0 bash ./deploy-prebuilt-remote.sh ./serendipity-prod-v1.0.0-linux-amd64.tar.gz
```

What `deploy-prebuilt-remote.sh` performs automatically:

1. Verifies `compose.prod.yml` has zero `build:` directives and `.env.prod` (`0600`) has zero `CHANGE_ME_` placeholders.
2. Verifies the `.sha256` digest, snapshots any currently running `serendipity-*` images on the VPS to `:prev` tags for instant `<5s` rollback, and loads the new prebuilt images via `gzip -dc <archive> | docker load`.
3. Starts isolated `postgres` (`up -d --no-build --wait postgres`) if `EXTERNAL_POSTGRES=false`.
4. Runs pending SQL migrations in a single transaction via `docker compose --profile ops run --rm migrate up` (using `MIGRATE_DATABASE_URL` owner credentials while runtime services use least-privilege `DATABASE_URL`).
5. Starts `api`, `worker`, `admin`, and `website` with `--no-build --wait`.
6. Verifies loopback `/healthz` and `/readyz` across `api`, `website`, and `admin`, then prunes dangling image layers.

---

## 5. Host TLS Edge Proxy & Security Boundaries

All containers bind exclusively to `127.0.0.1` on the VPS host:

- `https://meetserendip.com` -> `http://127.0.0.1:8082` (`website`)
- `https://ops.meetserendip.com` -> `http://127.0.0.1:8083` (`admin`, which internally proxies `/api/*` -> `http://api:4000/*`)
- `https://api.meetserendip.com` -> `http://127.0.0.1:4000` (`api`)

**Mandatory Edge Proxy Rule:** Block external access to `/metrics` on `api.meetserendip.com` at the host TLS reverse proxy (`location = /metrics { return 404; }`). Prometheus scrapes `http://api:4000/metrics` internally over the `app_edge` Docker network.

---

## 6. Post-Deploy Health & Operational Verification

```bash
# 1. Container status & resource usage (confirm < 1.6 GB combined RSS)
docker compose -f compose.prod.yml --env-file .env.prod ps
docker stats --no-stream

# 2. API liveness & database/migration readiness
curl -fsS http://127.0.0.1:4000/healthz
curl -fsS http://127.0.0.1:4000/readyz
# Expected: {"status":"ready","checks":{"process":"running","database":"ok"},"migrations":{"pending":0,"newer":0}}

# 3. Public website, Google Play account deletion page, RFC 9116 security.txt, sitemap & Admin Ops Console liveness
curl -fsS http://127.0.0.1:8082/healthz
curl -fsS http://127.0.0.1:8082/delete-account.html >/dev/null
curl -fsS http://127.0.0.1:8082/.well-known/security.txt
curl -fsS http://127.0.0.1:8082/sitemap.xml >/dev/null
curl -fsS http://127.0.0.1:8082/manifest.webmanifest >/dev/null
curl -fsS http://127.0.0.1:8083/healthz
curl -fsS http://127.0.0.1:8083/api/readyz

# 4. Verify RBAC Staff Admin endpoint (401 without token, 200 with operator token)
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:8083/api/v1/admin/me   # Expected: 401
```

### Periodic Maintenance Jobs

The background `worker` runs continuous matching, negotiation, and expiry loops (`WORKER_INTERVAL_MS=30000`). For storage/privacy housekeeping jobs (`media-cleanup`, `invite-expiry`, `privacy-cleanup`), monitor structured logs via:

```bash
docker compose -f compose.prod.yml --env-file .env.prod logs --tail=100 api worker
```

---

## 7. Backup, Restore, Rollback & Emergency Recovery

### A. Automated PostgreSQL Backup & Verified Restore (`0600` + TOC + SHA-256)

Run `backup-postgres-prod.sh` before every schema release and via daily cron (`RETENTION_DAYS=14` default):

```bash
# Capture compressed custom-format dump + pg_restore --list TOC check + .sha256 digest
bash ./backup-postgres-prod.sh

# Restore from a verified backup (automatically captures a pre-restore safety snapshot first,
# stops api/worker, runs single-transaction pg_restore + migrate up, and checks /readyz):
bash ./restore-postgres-prod.sh ./backups/postgres/serendipity_prod_<timestamp>.dump --confirm-restore
```

### B. `<5-Second` Zero-Build Application Rollback (`rollback-prod.sh`)

`deploy-prebuilt-remote.sh` automatically tags the previously running images as `:prev` before applying a new release. To revert `api`, `worker`, `admin`, and `website` to `:prev` in under 5 seconds with `--no-build --wait` and automatic `/healthz` + `/readyz` verification:

```bash
IMAGE_TAG=v1.0.0 bash ./rollback-prod.sh
```

### C. Application + Schema Down-Migration Rollback

By default, `rollback-prod.sh` leaves backward-compatible SQL migrations intact. When a release requires rolling back the latest SQL migration (`-- Down Migration` in `infra/migrations/`) in a single transaction before restoring `:prev` images:

```bash
IMAGE_TAG=v1.0.0 bash ./rollback-prod.sh --rollback-migration 1 --confirm-db-rollback
```

### D. Emergency Feature Kill Switches (Zero Code Rollback)

To halt commercial bookings or autonomous matching immediately without rolling back schema or images, update `.env.prod` and recreate `api` + `worker`:

- `FEATURE_PAID_BOOKING=false` — halts paid payment-order creation while preserving existing refund/webhook settlement.
- `FEATURE_A2A_NEGOTIATION=false` — pauses new autonomous A2A match negotiations.
- `FEATURE_LIVE_CHAT=false` — disables post-date live chat writes during moderation emergencies.

```bash
IMAGE_TAG=v1.0.0 docker compose -f compose.prod.yml --env-file .env.prod \
  up -d --no-build --wait api worker
```
