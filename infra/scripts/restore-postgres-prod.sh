#!/usr/bin/env bash
# ==============================================================================
# Safe Production PostgreSQL Restore (`pg_restore` + Pre-Restore Snapshot + Readiness)
# ==============================================================================
# Safety guardrails:
#   1. Requires explicit `--confirm-restore` flag to prevent accidental data loss.
#   2. Verifies `.sha256` checksum and `pg_restore --list` archive TOC before touching DB.
#   3. Captures an automatic pre-restore safety dump via `backup-postgres-prod.sh`.
#   4. Stops `api` and `worker`, restores in `--single-transaction --clean --if-exists`,
#      runs `migrate up` so schema matches deployed images, restarts `api` & `worker`,
#      and verifies loopback `/readyz`.
#
# Usage on VPS:
#   bash ./infra/scripts/restore-postgres-prod.sh ./backups/postgres/serendipity_prod_20261220T120000Z.dump --confirm-restore
# ==============================================================================
set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKUP_FILE=""
CONFIRM_RESTORE="false"
SKIP_PRE_BACKUP="false"
SKIP_CHECKSUM="false"

while [ $# -gt 0 ]; do
  case "$1" in
    --confirm-restore)
      CONFIRM_RESTORE="true"
      shift
      ;;
    --skip-pre-backup)
      SKIP_PRE_BACKUP="true"
      shift
      ;;
    --skip-checksum)
      SKIP_CHECKSUM="true"
      shift
      ;;
    -*)
      echo "ERROR: Unknown flag '$1'." >&2
      exit 1
      ;;
    *)
      if [ -z "${BACKUP_FILE}" ]; then
        BACKUP_FILE="$1"
        shift
      else
        echo "ERROR: Unexpected extra positional argument '$1'." >&2
        exit 1
      fi
      ;;
  esac
done

if [ -z "${BACKUP_FILE}" ] || [ "${CONFIRM_RESTORE}" != "true" ]; then
  cat >&2 <<'EOF'
ERROR: Missing backup path or explicit confirmation flag.
Usage:
  bash ./infra/scripts/restore-postgres-prod.sh <path/to/backup.dump> --confirm-restore [--skip-pre-backup] [--skip-checksum]
EOF
  exit 1
fi

if [ ! -s "${BACKUP_FILE}" ]; then
  echo "ERROR: Backup file '${BACKUP_FILE}' does not exist or is empty." >&2
  exit 1
fi

ENV_FILE="${ENV_FILE:-.env.prod}"
BACKUP_DIR="${BACKUP_DIR:-./backups/postgres}"
EXTERNAL_POSTGRES="${EXTERNAL_POSTGRES:-false}"
IMAGE_PREFIX="${IMAGE_PREFIX:-serendipity}"
IMAGE_TAG="${IMAGE_TAG:-latest}"
POSTGRES_IMAGE_TAG="${POSTGRES_IMAGE_TAG:-17}"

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

if [ ! -f "${ENV_FILE}" ]; then
  echo "ERROR: Production env file '${ENV_FILE}' not found." >&2
  exit 1
fi

# 1. Checksum verification before any live service disruption.
if [ "${SKIP_CHECKSUM}" != "true" ]; then
  if [ ! -f "${BACKUP_FILE}.sha256" ]; then
    echo "ERROR: Checksum file '${BACKUP_FILE}.sha256' missing (pass --skip-checksum only if manually verified)." >&2
    exit 1
  fi
  echo "==> Verifying SHA-256 checksum for ${BACKUP_FILE} ..."
  if command -v sha256sum >/dev/null 2>&1; then
    (cd "$(dirname "${BACKUP_FILE}")" && sha256sum -c "$(basename "${BACKUP_FILE}.sha256")")
  elif command -v shasum >/dev/null 2>&1; then
    (cd "$(dirname "${BACKUP_FILE}")" && shasum -a 256 -c "$(basename "${BACKUP_FILE}.sha256")")
  else
    echo "ERROR: Neither sha256sum nor shasum is installed to verify checksum." >&2
    exit 1
  fi
fi

read_env_var() {
  local key="$1"
  local fallback="$2"
  local val=""
  val="$(grep -E "^${key}=" "${ENV_FILE}" | tail -n1 | cut -d= -f2- || true)"
  echo "${val:-${fallback}}"
}

PG_USER="$(read_env_var "POSTGRES_USER" "serendipity_owner")"
PG_DB="$(read_env_var "POSTGRES_DB" "serendipity_prod")"
API_BIND_ADDR="$(read_env_var "API_BIND" "127.0.0.1:4000")"

# 2. Validate archive TOC header before stopping live containers.
echo "==> Validating pg_dump archive header..."
if [ "${EXTERNAL_POSTGRES}" = "true" ]; then
  docker run --rm -i "${IMAGE_PREFIX}-postgres:${POSTGRES_IMAGE_TAG}" pg_restore --list < "${BACKUP_FILE}" >/dev/null
else
  docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" exec -T postgres pg_restore --list < "${BACKUP_FILE}" >/dev/null
fi

# 3. Capture automatic pre-restore safety snapshot of current DB state.
if [ "${SKIP_PRE_BACKUP}" != "true" ]; then
  mkdir -p "${BACKUP_DIR}"
  chmod 0700 "${BACKUP_DIR}"
  PRE_DUMP="${BACKUP_DIR}/${PG_DB}_pre_restore_$(date -u +%Y%m%dT%H%M%SZ).dump"
  echo "==> Capturing pre-restore safety snapshot -> ${PRE_DUMP} ..."
  COMPOSE_FILE="${COMPOSE_FILE}" ENV_FILE="${ENV_FILE}" EXTERNAL_POSTGRES="${EXTERNAL_POSTGRES}" \
    IMAGE_PREFIX="${IMAGE_PREFIX}" POSTGRES_IMAGE_TAG="${POSTGRES_IMAGE_TAG}" \
    bash "${SCRIPT_DIR}/backup-postgres-prod.sh" "${PRE_DUMP}"
fi

export IMAGE_PREFIX IMAGE_TAG POSTGRES_IMAGE_TAG

# 4. Quiesce `api` and `worker` so no transactions race the restore.
echo "==> Stopping api and worker during database restore..."
docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" stop api worker

# 5. Terminate remaining sessions & restore cleanly inside a single transaction.
echo "==> Restoring '${BACKUP_FILE}' into '${PG_DB}' (--single-transaction --clean --if-exists)..."
if [ "${EXTERNAL_POSTGRES}" = "true" ]; then
  TARGET_URL="$(read_env_var "MIGRATE_DATABASE_URL" "")"
  if [ -z "${TARGET_URL}" ]; then
    TARGET_URL="$(read_env_var "DATABASE_URL" "")"
  fi
  docker run --rm -i \
    -e "TARGET_DB_URL=${TARGET_URL}" \
    "${IMAGE_PREFIX}-postgres:${POSTGRES_IMAGE_TAG}" \
    sh -c 'pg_restore --dbname="$TARGET_DB_URL" --clean --if-exists --no-owner --no-privileges --single-transaction' < "${BACKUP_FILE}"
else
  docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" exec -T postgres \
    psql -U "${PG_USER}" -d postgres -v ON_ERROR_STOP=1 -c \
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${PG_DB}' AND pid <> pg_backend_pid();" >/dev/null
  docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" exec -T postgres \
    pg_restore -U "${PG_USER}" -d "${PG_DB}" --clean --if-exists --no-owner --no-privileges --single-transaction < "${BACKUP_FILE}"
fi

# 6. Apply any newer migrations required by the currently deployed `api` image.
echo "==> Ensuring schema migrations match deployed images..."
docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" --profile ops run --rm migrate up

# 7. Restart `api` and `worker` with `--no-build --wait` and verify `/readyz`.
echo "==> Restarting api and worker (--no-build --wait)..."
docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" up -d --no-build --wait api worker

if command -v curl >/dev/null 2>&1; then
  echo "==> Verifying API /healthz and /readyz..."
  curl -fsS "http://${API_BIND_ADDR}/healthz" >/dev/null
  curl -fsS "http://${API_BIND_ADDR}/readyz" >/dev/null
fi

echo "==> Database restore and service readiness verification completed cleanly."
