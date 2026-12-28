# infra/

Production containerization, database migrations, environment templates, Prometheus monitoring, automated backup/restore, `<5s` rollback, and local-image-build deployment automation.

| Directory       | What                                                                                                                                                                                                                                                                                                                |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docker/`       | Multi-stage `linux/amd64` production Dockerfiles (`api`, `worker`, `migrate`, `admin`, `website`, `postgres`), hardened Nginx configs (`/.well-known/security.txt`, `/manifest.webmanifest`, `/sitemap.xml`, `/api` proxy), `compose.dev.yml`, and zero-build `compose.prod.yml` (tuned for a shared ~4 GB RAM VPS) |
| `environments/` | `dev`, `test`, `staging`, and `prod` definitions plus `.env.dev.example` and `.env.prod.example` (never real secrets)                                                                                                                                                                                               |
| `migrations/`   | Transactional PostgreSQL 17 + PostGIS 3 + pgvector 0.8 SQL migrations (`0001`–`0022`, including `0021_safe_public_venues.sql` `10:00–21:30` public-venue invariants and `0022_agent_long_term_memory.sql` 3-tier memory & 8D Bayesian posteriors)                                                                   |
| `monitoring/`   | Turnkey `prometheus.yml`, `alerts.yml` (availability, latency, payment webhook integrity, high-risk safety holds, staff RBAC), and `promtool` unit tests (`npm run test:alerts`)                                                                                                                                    |
| `postgres/`     | `install-ubuntu.sh`: PostgreSQL 17 + PostGIS + pgvector installer for local DB tests and CI                                                                                                                                                                                                                         |
| `scripts/`      | `build-prod-images.ps1`, `build-prod-images.sh`, `deploy-prebuilt-remote.sh`, `rollback-prod.sh`, `backup-postgres-prod.sh`, `restore-postgres-prod.sh`, and `migrate-prod.mjs`                                                                                                                                     |

## Production Deployment Workflow (Mandatory Local Build Only)

The target production VPS shares ~4 GB RAM across multiple live services. **Never** run `docker build`, `docker compose build`, `npm ci`, or `npm run build` on the production server.

1. **Build & package `linux/amd64` images locally** on your workstation:

   ```powershell
   # Windows PowerShell
   npm run prod:build-images:ps1 -- -ImageTag v1.0.0
   ```

   ```bash
   # Linux / macOS / WSL
   IMAGE_TAG=v1.0.0 npm run prod:build-images
   ```

   This builds `serendipity-{postgres:17,migrate,api,worker,admin,website}` for `linux/amd64`, verifies target architecture, and writes `infra/dist/serendipity-prod-v1.0.0-linux-amd64.tar.gz` + `.sha256`.

2. **Upload the prebuilt bundle** and operational scripts to the VPS:

   ```bash
   scp infra/dist/serendipity-prod-v1.0.0-linux-amd64.tar.gz* \
     infra/docker/compose.prod.yml \
     infra/scripts/deploy-prebuilt-remote.sh \
     infra/scripts/rollback-prod.sh \
     infra/scripts/backup-postgres-prod.sh \
     infra/scripts/restore-postgres-prod.sh \
     deploy@<vps-ip>:/opt/serendipity/
   ```

3. **Load, migrate, and restart on the VPS** (zero compilation; snapshots running images as `:prev` and auto-rolls back if `/healthz` or `/readyz` fails):

   ```bash
   ssh deploy@<vps-ip> "cd /opt/serendipity && IMAGE_TAG=v1.0.0 bash ./deploy-prebuilt-remote.sh ./serendipity-prod-v1.0.0-linux-amd64.tar.gz"
   ```

## Emergency `<5-Second` Rollback & PostgreSQL Backup / Restore

```bash
# Instant zero-build rollback to the pre-deploy `:prev` images (<5s, keeps backward-compatible migrations)
IMAGE_TAG=v1.0.0 bash ./infra/scripts/rollback-prod.sh

# Capture compressed mode-0600 pg_dump custom archive + TOC check + SHA-256 + 14-day retention pruning
bash ./infra/scripts/backup-postgres-prod.sh

# Safe single-transaction pg_restore (verifies SHA-256 + TOC, captures pre-restore safety snapshot, stops api/worker, restores, runs migrate up, verifies /readyz)
bash ./infra/scripts/restore-postgres-prod.sh ./backups/postgres/serendipity_prod_20261220T120000Z.dump --confirm-restore
```

## Environment Isolation & Database Migrations

Environments never share a database or secrets (PLAN-001 P01-02): `@serendipity/config` refuses to start a process (including `serendipity-migrate`) whose database name, TLS `sslmode`, or `SECRET_STORE` URI belongs to another environment ([ADR-0004](../docs/adr/0004-environments-and-configuration.md)).

Migrations are plain SQL, one file each with `-- Up Migration` and `-- Down Migration` sections ([ADR-0003](../docs/adr/0003-database-schema-and-migrations.md)):

```bash
# Local dev
DATABASE_URL=postgresql://serendipity:serendipity@127.0.0.1:55432/serendipity_dev npm run db:migrate
DATABASE_URL=postgresql://serendipity:serendipity@127.0.0.1:55432/serendipity_dev npm run db:rollback

# Production (via prebuilt serendipity-migrate container)
docker compose -f infra/docker/compose.prod.yml --env-file .env.prod --profile ops run --rm migrate up
docker compose -f infra/docker/compose.prod.yml --env-file .env.prod --profile ops run --rm migrate down 1
```
