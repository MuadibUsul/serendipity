#!/usr/bin/env bash
# ==============================================================================
# Zero-Build Remote Production Deployment Helper (for ~4 GB RAM Shared VPS)
# ==============================================================================
# 1. Snapshots currently running/installed images as `:prev` for <5s rollback.
# 2. Loads prebuilt `linux/amd64` container images (`docker load`).
# 3. Applies pending PostgreSQL migrations via self-contained `serendipity-migrate`.
# 4. Restarts services with `--no-build --wait` and verifies `/healthz` + `/readyz`.
# 5. Automatically rolls back to `:prev` (when `AUTO_ROLLBACK=true` and `:prev` exists)
#    if rollout or post-deploy readiness checks fail.
#
# NEVER executes `docker build`, `docker compose build`, `npm ci`, or `npm run build`!
#
# Usage on VPS:
#   IMAGE_TAG=v1.0.0 bash ./deploy-prebuilt-remote.sh ./serendipity-prod-v1.0.0-linux-amd64.tar.gz
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ARCHIVE_PATH="${1:-}"
IMAGE_PREFIX="${IMAGE_PREFIX:-serendipity}"
IMAGE_TAG="${IMAGE_TAG:-latest}"
POSTGRES_IMAGE_TAG="${POSTGRES_IMAGE_TAG:-17}"
ENV_FILE="${ENV_FILE:-.env.prod}"
EXTERNAL_POSTGRES="${EXTERNAL_POSTGRES:-false}"
PRUNE_DANGLING_IMAGES="${PRUNE_DANGLING_IMAGES:-true}"
AUTO_ROLLBACK="${AUTO_ROLLBACK:-true}"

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

if [ -f "${SCRIPT_DIR}/rollback-prod.sh" ]; then
  ROLLBACK_SCRIPT="${SCRIPT_DIR}/rollback-prod.sh"
elif [ -f "./infra/scripts/rollback-prod.sh" ]; then
  ROLLBACK_SCRIPT="./infra/scripts/rollback-prod.sh"
else
  ROLLBACK_SCRIPT="./rollback-prod.sh"
fi

# 1. Hard guard: refuse any compose file containing a `build:` directive on the VPS.
if grep -Eq '^[[:space:]]*build:' "${COMPOSE_FILE}"; then
  echo "ERROR: ${COMPOSE_FILE} contains a 'build:' directive! Remote builds are strictly forbidden on the 4 GB VPS." >&2
  exit 1
fi

# 2. Validate `.env.prod` presence, file mode, and absence of unreplaced `CHANGE_ME_` placeholders.
if [ ! -f "${ENV_FILE}" ]; then
  echo "ERROR: Production env file '${ENV_FILE}' not found (copy from infra/environments/.env.prod.example and populate secrets)." >&2
  exit 1
fi

env_perms="$(stat -c '%a' "${ENV_FILE}" 2>/dev/null || stat -f '%Lp' "${ENV_FILE}" 2>/dev/null || echo '')"
if [ -n "${env_perms}" ] && [ "${env_perms}" != "600" ] && [ "${env_perms}" != "400" ]; then
  echo "==> Tightening permissions on ${ENV_FILE} (was ${env_perms}, setting 0600)..."
  chmod 0600 "${ENV_FILE}"
fi

if grep -Eq '^[^#]*CHANGE_ME_' "${ENV_FILE}"; then
  echo "ERROR: ${ENV_FILE} still contains placeholder 'CHANGE_ME_' values. Replace all placeholders with real production secrets." >&2
  exit 1
fi

# 3. Snapshot currently active images as `:prev` BEFORE loading the new image bundle.
APP_SERVICES=(migrate api worker admin website)
PREV_TAGGED_COUNT=0

snapshot_prev_image() {
  local svc="$1"
  local fallback_tag="$2"
  local prev_ref="${IMAGE_PREFIX}-${svc}:prev"
  local src_id=""

  local cid=""
  cid="$(docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" ps -q "${svc}" 2>/dev/null | head -n1 || true)"
  if [ -n "${cid}" ]; then
    src_id="$(docker inspect --format '{{.Image}}' "${cid}" 2>/dev/null || true)"
  fi

  if [ -z "${src_id}" ] && docker image inspect "${IMAGE_PREFIX}-${svc}:${fallback_tag}" >/dev/null 2>&1; then
    src_id="$(docker image inspect --format '{{.Id}}' "${IMAGE_PREFIX}-${svc}:${fallback_tag}" 2>/dev/null || true)"
  fi

  if [ -z "${src_id}" ] && docker image inspect "${IMAGE_PREFIX}-${svc}:latest" >/dev/null 2>&1; then
    src_id="$(docker image inspect --format '{{.Id}}' "${IMAGE_PREFIX}-${svc}:latest" 2>/dev/null || true)"
  fi

  if [ -n "${src_id}" ]; then
    docker tag "${src_id}" "${prev_ref}"
    return 0
  fi
  return 1
}

echo "==> Snapshotting existing images as :prev (for <5s instant rollback)..."
for svc in "${APP_SERVICES[@]}"; do
  if snapshot_prev_image "${svc}" "${IMAGE_TAG}"; then
    PREV_TAGGED_COUNT=$((PREV_TAGGED_COUNT + 1))
  fi
done
if [ "${EXTERNAL_POSTGRES}" != "true" ]; then
  snapshot_prev_image "postgres" "${POSTGRES_IMAGE_TAG}" || true
fi

PREV_SNAPSHOT_READY="false"
if [ "${PREV_TAGGED_COUNT}" -eq "${#APP_SERVICES[@]}" ]; then
  PREV_SNAPSHOT_READY="true"
  echo "    Tagged all ${PREV_TAGGED_COUNT} active app images as ${IMAGE_PREFIX}-<service>:prev."
else
  echo "    First deploy or partial image set (${PREV_TAGGED_COUNT}/${#APP_SERVICES[@]} :prev tags available)."
fi

# 4. Verify checksum (if present) and `docker load` the prebuilt image bundle (or `docker compose pull` if registry-backed).
if [ -n "${ARCHIVE_PATH}" ]; then
  if [ ! -f "${ARCHIVE_PATH}" ]; then
    echo "ERROR: Archive '${ARCHIVE_PATH}' does not exist." >&2
    exit 1
  fi

  if [ -f "${ARCHIVE_PATH}.sha256" ] && command -v sha256sum >/dev/null 2>&1; then
    echo "==> Verifying SHA-256 checksum for ${ARCHIVE_PATH} ..."
    (cd "$(dirname "${ARCHIVE_PATH}")" && sha256sum -c "$(basename "${ARCHIVE_PATH}.sha256")")
  fi

  echo "==> Loading prebuilt linux/amd64 images from ${ARCHIVE_PATH} (zero compilation)..."
  case "${ARCHIVE_PATH}" in
    *.tar.gz|*.tgz)
      gzip -dc "${ARCHIVE_PATH}" | docker load
      ;;
    *.tar)
      docker load -i "${ARCHIVE_PATH}"
      ;;
    *)
      echo "ERROR: Unsupported archive format '${ARCHIVE_PATH}' (expected .tar, .tar.gz, or .tgz)." >&2
      exit 1
      ;;
  esac
elif [ "${IMAGE_PULL_POLICY:-missing}" = "always" ]; then
  echo "==> Pulling prebuilt images from registry..."
  IMAGE_PREFIX="${IMAGE_PREFIX}" IMAGE_TAG="${IMAGE_TAG}" POSTGRES_IMAGE_TAG="${POSTGRES_IMAGE_TAG}" \
    docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" pull
fi

# 5. Assert every required prebuilt image exists locally before touching running containers.
REQUIRED_IMAGES=(
  "${IMAGE_PREFIX}-migrate:${IMAGE_TAG}"
  "${IMAGE_PREFIX}-api:${IMAGE_TAG}"
  "${IMAGE_PREFIX}-worker:${IMAGE_TAG}"
  "${IMAGE_PREFIX}-admin:${IMAGE_TAG}"
  "${IMAGE_PREFIX}-website:${IMAGE_TAG}"
)
if [ "${EXTERNAL_POSTGRES}" != "true" ]; then
  REQUIRED_IMAGES=("${IMAGE_PREFIX}-postgres:${POSTGRES_IMAGE_TAG}" "${REQUIRED_IMAGES[@]}")
fi

for img in "${REQUIRED_IMAGES[@]}"; do
  if ! docker image inspect "${img}" >/dev/null 2>&1; then
    echo "ERROR: Prebuilt image '${img}' is missing locally. Load it via docker load before deploying." >&2
    exit 1
  fi
done

export IMAGE_PREFIX IMAGE_TAG POSTGRES_IMAGE_TAG

# 6. Ensure PostgreSQL is running & healthy (when self-hosted on the isolated `db_internal` network).
if [ "${EXTERNAL_POSTGRES}" != "true" ]; then
  echo "==> Starting isolated PostgreSQL 17 service (--no-build)..."
  docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" up -d --no-build --wait postgres
fi

# 7. Apply pending database migrations in a single transaction BEFORE rolling out application services.
echo "==> Running database migrations via prebuilt ${IMAGE_PREFIX}-migrate:${IMAGE_TAG} ..."
docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" --profile ops run --rm migrate up

# 8. Roll out prebuilt application & edge containers (`--no-build --wait`) and verify loopback `/healthz` + `/readyz`.
API_BIND_ADDR="$(grep -E '^API_BIND=' "${ENV_FILE}" | tail -n1 | cut -d= -f2- || true)"
API_BIND_ADDR="${API_BIND_ADDR:-127.0.0.1:4000}"
WEBSITE_BIND_ADDR="$(grep -E '^WEBSITE_BIND=' "${ENV_FILE}" | tail -n1 | cut -d= -f2- || true)"
WEBSITE_BIND_ADDR="${WEBSITE_BIND_ADDR:-127.0.0.1:8082}"
ADMIN_BIND_ADDR="$(grep -E '^ADMIN_BIND=' "${ENV_FILE}" | tail -n1 | cut -d= -f2- || true)"
ADMIN_BIND_ADDR="${ADMIN_BIND_ADDR:-127.0.0.1:8083}"

rollout_and_verify() {
  echo "==> Starting prebuilt production services (api, worker, admin, website) with --no-build..."
  docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" up -d --no-build --wait api worker admin website

  if command -v curl >/dev/null 2>&1; then
    echo "==> Verifying loopback health & readiness endpoints..."
    curl -fsS "http://${API_BIND_ADDR}/healthz" >/dev/null
    curl -fsS "http://${API_BIND_ADDR}/readyz" >/dev/null
    curl -fsS "http://${WEBSITE_BIND_ADDR}/healthz" >/dev/null
    curl -fsS "http://${ADMIN_BIND_ADDR}/healthz" >/dev/null
  fi
}

if ! rollout_and_verify; then
  echo "ERROR: Service rollout or post-deploy /healthz /readyz verification failed!" >&2
  if [ "${AUTO_ROLLBACK}" = "true" ] && [ "${PREV_SNAPSHOT_READY}" = "true" ] && [ -f "${ROLLBACK_SCRIPT}" ]; then
    echo "==> AUTO_ROLLBACK=true: triggering immediate zero-build rollback to :prev ..." >&2
    COMPOSE_FILE="${COMPOSE_FILE}" ENV_FILE="${ENV_FILE}" IMAGE_PREFIX="${IMAGE_PREFIX}" IMAGE_TAG="${IMAGE_TAG}" \
      bash "${ROLLBACK_SCRIPT}"
  elif [ "${PREV_SNAPSHOT_READY}" = "true" ]; then
    echo "==> To roll back immediately (<5s) to the previous known-good images, run:" >&2
    echo "    COMPOSE_FILE=${COMPOSE_FILE} ENV_FILE=${ENV_FILE} IMAGE_TAG=${IMAGE_TAG} bash ${ROLLBACK_SCRIPT}" >&2
  fi
  exit 1
fi

if [ "${PRUNE_DANGLING_IMAGES}" = "true" ]; then
  docker image prune -f >/dev/null 2>&1 || true
fi

echo "==> Deployment succeeded cleanly (IMAGE_TAG=${IMAGE_TAG})."
echo "    Instant emergency rollback available via: IMAGE_TAG=${IMAGE_TAG} bash ${ROLLBACK_SCRIPT}"
docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" ps
