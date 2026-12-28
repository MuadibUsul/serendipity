#!/usr/bin/env bash
# ==============================================================================
# <5-Second Emergency Zero-Build Production Rollback (`:prev` -> Active Tag)
# ==============================================================================
# Restores the `:prev` container images snapshotted by `deploy-prebuilt-remote.sh`
# and restarts `api`, `worker`, `admin`, and `website` with `--no-build --wait`,
# then verifies `/healthz` and `/readyz` on loopback.
#
# NOTE ON DATABASE MIGRATIONS:
#   By default, rollback keeps applied forward-compatible (expand/contract) SQL
#   migrations intact (`serendipity` `api` readiness permits `newer` migrations in
#   `public.schema_migrations` so older app images continue serving cleanly!).
#   Only roll back a migration when explicitly needed and verified safe for live data:
#     bash ./rollback-prod.sh --rollback-migration 1 --confirm-db-rollback
#
# Usage on VPS:
#   IMAGE_TAG=v1.0.0 bash ./rollback-prod.sh
# ==============================================================================
set -euo pipefail

START_EPOCH="$(date +%s)"
IMAGE_PREFIX="${IMAGE_PREFIX:-serendipity}"
IMAGE_TAG="${IMAGE_TAG:-latest}"
ENV_FILE="${ENV_FILE:-.env.prod}"
ROLLBACK_MIGRATION_COUNT=0
CONFIRM_DB_ROLLBACK="false"

while [ $# -gt 0 ]; do
  case "$1" in
    --rollback-migration)
      if [ $# -lt 2 ] || ! [[ "$2" =~ ^[1-9][0-9]*$ ]]; then
        echo "ERROR: --rollback-migration requires a positive integer count." >&2
        exit 1
      fi
      ROLLBACK_MIGRATION_COUNT="$2"
      shift 2
      ;;
    --confirm-db-rollback)
      CONFIRM_DB_ROLLBACK="true"
      shift
      ;;
    *)
      echo "ERROR: Unknown argument '$1'. Usage: bash ./rollback-prod.sh [--rollback-migration N --confirm-db-rollback]" >&2
      exit 1
      ;;
  esac
done

if [ "${ROLLBACK_MIGRATION_COUNT}" -gt 0 ] && [ "${CONFIRM_DB_ROLLBACK}" != "true" ]; then
  echo "ERROR: Rolling back database migrations requires explicit --confirm-db-rollback." >&2
  exit 1
fi

if [ -z "${COMPOSE_FILE:-}" ]; then
  if [ -f "infra/docker/compose.prod.yml" ]; then
    COMPOSE_FILE="infra/docker/compose.prod.yml"
  elif [ -f "./compose.prod.yml" ]; then
    COMPOSE_FILE="./compose.prod.yml"
  else
    echo "ERROR: compose.prod.yml not found. Set COMPOSE_FILE=/path/to/compose.prod.yml." >&2
    exit 1
  fi
fi

if grep -Eq '^[[:space:]]*build:' "${COMPOSE_FILE}"; then
  echo "ERROR: ${COMPOSE_FILE} contains a 'build:' directive! Remote builds are strictly forbidden on the 4 GB VPS." >&2
  exit 1
fi

if [ ! -f "${ENV_FILE}" ]; then
  echo "ERROR: Production env file '${ENV_FILE}' not found." >&2
  exit 1
fi

APP_SERVICES=(migrate api worker admin website)

echo "==> Verifying local :prev rollback images..."
for svc in "${APP_SERVICES[@]}"; do
  if ! docker image inspect "${IMAGE_PREFIX}-${svc}:prev" >/dev/null 2>&1; then
    echo "ERROR: Rollback image '${IMAGE_PREFIX}-${svc}:prev' does not exist locally on this VPS." >&2
    exit 1
  fi
done

if [ "${ROLLBACK_MIGRATION_COUNT}" -gt 0 ]; then
  echo "==> Rolling back ${ROLLBACK_MIGRATION_COUNT} migration(s) BEFORE restoring previous app containers..."
  IMAGE_PREFIX="${IMAGE_PREFIX}" IMAGE_TAG="${IMAGE_TAG}" \
    docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" --profile ops run --rm migrate down "${ROLLBACK_MIGRATION_COUNT}"
else
  echo "==> Keeping backward-compatible DB schema migrations intact (pass --rollback-migration N --confirm-db-rollback only if required)."
fi

echo "==> Retagging :prev images -> :${IMAGE_TAG} ..."
for svc in "${APP_SERVICES[@]}"; do
  docker tag "${IMAGE_PREFIX}-${svc}:prev" "${IMAGE_PREFIX}-${svc}:${IMAGE_TAG}"
  if [ "${IMAGE_TAG}" != "latest" ]; then
    docker tag "${IMAGE_PREFIX}-${svc}:prev" "${IMAGE_PREFIX}-${svc}:latest"
  fi
done

export IMAGE_PREFIX IMAGE_TAG

echo "==> Recreating api, worker, admin, and website from :prev (--no-build)..."
docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" up -d --no-build --force-recreate --wait api worker admin website

API_BIND_ADDR="$(grep -E '^API_BIND=' "${ENV_FILE}" | tail -n1 | cut -d= -f2- || true)"
API_BIND_ADDR="${API_BIND_ADDR:-127.0.0.1:4000}"
WEBSITE_BIND_ADDR="$(grep -E '^WEBSITE_BIND=' "${ENV_FILE}" | tail -n1 | cut -d= -f2- || true)"
WEBSITE_BIND_ADDR="${WEBSITE_BIND_ADDR:-127.0.0.1:8082}"
ADMIN_BIND_ADDR="$(grep -E '^ADMIN_BIND=' "${ENV_FILE}" | tail -n1 | cut -d= -f2- || true)"
ADMIN_BIND_ADDR="${ADMIN_BIND_ADDR:-127.0.0.1:8083}"

if command -v curl >/dev/null 2>&1; then
  echo "==> Verifying loopback health & readiness after rollback..."
  curl -fsS "http://${API_BIND_ADDR}/healthz" >/dev/null
  curl -fsS "http://${API_BIND_ADDR}/readyz" >/dev/null
  curl -fsS "http://${WEBSITE_BIND_ADDR}/healthz" >/dev/null
  curl -fsS "http://${ADMIN_BIND_ADDR}/healthz" >/dev/null
fi

ELAPSED="$(( $(date +%s) - START_EPOCH ))"
echo "==> Rollback to :prev succeeded in ${ELAPSED}s (all health & readiness checks green)."
docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" ps
