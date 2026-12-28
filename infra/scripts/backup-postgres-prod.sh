#!/usr/bin/env bash
# ==============================================================================
# Production PostgreSQL Backup (`pg_dump --format=custom` + TOC check + SHA-256)
# ==============================================================================
# Captures a compressed custom-format PostgreSQL dump from the isolated `postgres`
# container (or external managed PostgreSQL when `EXTERNAL_POSTGRES=true`), enforces
# `0600` permissions from file creation, validates the dump archive TOC via
# `pg_restore --list`, writes a `.sha256` digest, and prunes backups older than
# `RETENTION_DAYS` (default: 14 days).
#
# Usage on VPS:
#   bash ./infra/scripts/backup-postgres-prod.sh [optional-output-file.dump]
# ==============================================================================
set -euo pipefail
umask 077

OUTPUT_OVERRIDE="${1:-}"
ENV_FILE="${ENV_FILE:-.env.prod}"
BACKUP_DIR="${BACKUP_DIR:-./backups/postgres}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
EXTERNAL_POSTGRES="${EXTERNAL_POSTGRES:-false}"
IMAGE_PREFIX="${IMAGE_PREFIX:-serendipity}"
POSTGRES_IMAGE_TAG="${POSTGRES_IMAGE_TAG:-17}"

if ! [[ "${RETENTION_DAYS}" =~ ^[0-9]+$ ]]; then
  echo "ERROR: RETENTION_DAYS must be a non-negative integer (got '${RETENTION_DAYS}')." >&2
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

if [ ! -f "${ENV_FILE}" ]; then
  echo "ERROR: Production env file '${ENV_FILE}' not found." >&2
  exit 1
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
TIMESTAMP_UTC="$(date -u +%Y%m%dT%H%M%SZ)"

if [ -n "${OUTPUT_OVERRIDE}" ]; then
  DUMP_PATH="${OUTPUT_OVERRIDE}"
  mkdir -p "$(dirname "${DUMP_PATH}")"
  chmod 0700 "$(dirname "${DUMP_PATH}")" 2>/dev/null || true
else
  mkdir -p "${BACKUP_DIR}"
  chmod 0700 "${BACKUP_DIR}"
  DUMP_PATH="${BACKUP_DIR}/${PG_DB}_${TIMESTAMP_UTC}.dump"
fi

TMP_PATH="${DUMP_PATH}.tmp.$$"
trap 'rm -f "${TMP_PATH}"' EXIT

echo "==> Dumping database '${PG_DB}' (custom compressed format, mode 0600)..."
if [ "${EXTERNAL_POSTGRES}" = "true" ]; then
  TARGET_URL="$(read_env_var "MIGRATE_DATABASE_URL" "")"
  if [ -z "${TARGET_URL}" ]; then
    TARGET_URL="$(read_env_var "DATABASE_URL" "")"
  fi
  if [ -z "${TARGET_URL}" ]; then
    echo "ERROR: DATABASE_URL is required in ${ENV_FILE} when EXTERNAL_POSTGRES=true." >&2
    exit 1
  fi
  docker run --rm -i \
    -e "TARGET_DB_URL=${TARGET_URL}" \
    "${IMAGE_PREFIX}-postgres:${POSTGRES_IMAGE_TAG}" \
    sh -c 'pg_dump "$TARGET_DB_URL" --format=custom --compress=6 --no-owner --no-privileges' > "${TMP_PATH}"
else
  docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" exec -T postgres \
    pg_dump -U "${PG_USER}" -d "${PG_DB}" --format=custom --compress=6 --no-owner --no-privileges > "${TMP_PATH}"
fi

chmod 0600 "${TMP_PATH}"

if [ ! -s "${TMP_PATH}" ]; then
  echo "ERROR: Generated backup '${TMP_PATH}' is empty!" >&2
  exit 1
fi

echo "==> Verifying pg_dump archive table-of-contents integrity..."
if [ "${EXTERNAL_POSTGRES}" = "true" ]; then
  docker run --rm -i "${IMAGE_PREFIX}-postgres:${POSTGRES_IMAGE_TAG}" pg_restore --list < "${TMP_PATH}" >/dev/null
else
  docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" exec -T postgres pg_restore --list < "${TMP_PATH}" >/dev/null
fi

mv -f "${TMP_PATH}" "${DUMP_PATH}"
chmod 0600 "${DUMP_PATH}"

DUMP_DIR="$(dirname "${DUMP_PATH}")"
DUMP_BASE="$(basename "${DUMP_PATH}")"
SHA_PATH="${DUMP_PATH}.sha256"

if command -v sha256sum >/dev/null 2>&1; then
  (cd "${DUMP_DIR}" && sha256sum "${DUMP_BASE}" > "${DUMP_BASE}.sha256")
elif command -v shasum >/dev/null 2>&1; then
  (cd "${DUMP_DIR}" && shasum -a 256 "${DUMP_BASE}" > "${DUMP_BASE}.sha256")
fi
if [ -f "${SHA_PATH}" ]; then
  chmod 0600 "${SHA_PATH}"
fi

if [ -z "${OUTPUT_OVERRIDE}" ] && [ "${RETENTION_DAYS}" -gt 0 ]; then
  echo "==> Pruning backups in ${BACKUP_DIR} older than ${RETENTION_DAYS} day(s)..."
  find "${BACKUP_DIR}" -maxdepth 1 -type f \( -name "${PG_DB}_*.dump" -o -name "${PG_DB}_*.dump.sha256" \) -mtime "+${RETENTION_DAYS}" -delete
fi

DUMP_BYTES="$(wc -c < "${DUMP_PATH}" | tr -d ' ')"
echo "==> Backup completed: ${DUMP_PATH} (${DUMP_BYTES} bytes)"
if [ -f "${SHA_PATH}" ]; then
  cat "${SHA_PATH}"
fi
