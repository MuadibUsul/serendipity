#!/usr/bin/env bash
# ==============================================================================
# Build & Package Prebuilt `linux/amd64` Production Images Locally
# ==============================================================================
# CRITICAL DEPLOYMENT RULE:
#   NEVER run `docker build`, `docker compose build`, `npm ci`, or `npm run build`
#   on the ~4 GB RAM production VPS. Run this script on a dev/CI workstation,
#   upload the generated `.tar.gz` + `.sha256` bundle, and deploy on the VPS via
#   `infra/scripts/deploy-prebuilt-remote.sh`.
#
# Environment / CLI overrides:
#   IMAGE_PREFIX=serendipity
#   IMAGE_TAG=<git-sha|v1.0.0>
#   POSTGRES_IMAGE_TAG=17
#   OUTPUT_DIR=infra/dist
#   INCLUDE_POSTGRES=true|false
#   SKIP_ARCHIVE=true|false
#   UPLOAD_TO=deploy@vps.example.com:/opt/serendipity
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
cd "${REPO_ROOT}"

IMAGE_PREFIX="${IMAGE_PREFIX:-serendipity}"
if [ -z "${IMAGE_TAG:-}" ]; then
  if git rev-parse --short=12 HEAD >/dev/null 2>&1; then
    IMAGE_TAG="$(git rev-parse --short=12 HEAD)"
  else
    IMAGE_TAG="latest"
  fi
fi
POSTGRES_IMAGE_TAG="${POSTGRES_IMAGE_TAG:-17}"
OUTPUT_DIR="${OUTPUT_DIR:-infra/dist}"
INCLUDE_POSTGRES="${INCLUDE_POSTGRES:-true}"
SKIP_ARCHIVE="${SKIP_ARCHIVE:-false}"
UPLOAD_TO="${UPLOAD_TO:-}"

echo "==> Verifying local Docker daemon..."
if ! docker version --format '{{.Server.Version}}' >/dev/null 2>&1; then
  echo "ERROR: Local Docker daemon is not reachable. Start Docker before building images." >&2
  exit 1
fi

BUILT_IMAGES=()

build_target() {
  local name="$1"
  local dockerfile="$2"
  local context="$3"
  local tag="$4"
  local also_latest="$5"

  local full_image="${IMAGE_PREFIX}-${name}:${tag}"
  echo "==> Building [${name}] -> ${full_image} (linux/amd64)..."

  local extra_tags=()
  if [ "${also_latest}" = "true" ] && [ "${tag}" != "latest" ]; then
    extra_tags=(-t "${IMAGE_PREFIX}-${name}:latest")
  fi

  docker build \
    --platform linux/amd64 \
    -f "${dockerfile}" \
    -t "${full_image}" \
    "${extra_tags[@]}" \
    "${context}"

  local arch
  arch="$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "${full_image}")"
  if [ "${arch}" != "linux/amd64" ]; then
    echo "ERROR: ${full_image} built as '${arch}', expected 'linux/amd64'." >&2
    exit 1
  fi

  BUILT_IMAGES+=("${full_image}")
}

if [ "${INCLUDE_POSTGRES}" = "true" ]; then
  build_target "postgres" "infra/docker/postgres/Dockerfile" "infra/docker/postgres" "${POSTGRES_IMAGE_TAG}" "false"
fi

build_target "migrate" "infra/docker/migrate.Dockerfile" "." "${IMAGE_TAG}" "true"
build_target "api"     "infra/docker/api.Dockerfile"     "." "${IMAGE_TAG}" "true"
build_target "worker"  "infra/docker/worker.Dockerfile"  "." "${IMAGE_TAG}" "true"
build_target "admin"   "infra/docker/admin.Dockerfile"   "." "${IMAGE_TAG}" "true"
build_target "website" "infra/docker/website.Dockerfile" "." "${IMAGE_TAG}" "true"

if [ "${SKIP_ARCHIVE}" = "true" ]; then
  echo "==> All linux/amd64 production images built and verified (SKIP_ARCHIVE=true)."
  exit 0
fi

mkdir -p "${OUTPUT_DIR}"
ARCHIVE_NAME="${IMAGE_PREFIX}-prod-${IMAGE_TAG}-linux-amd64.tar.gz"
ARCHIVE_PATH="${OUTPUT_DIR}/${ARCHIVE_NAME}"
CHECKSUM_PATH="${ARCHIVE_PATH}.sha256"

echo "==> Exporting prebuilt images via docker save -> ${ARCHIVE_PATH} ..."
docker save "${BUILT_IMAGES[@]}" | gzip -c > "${ARCHIVE_PATH}"

if command -v sha256sum >/dev/null 2>&1; then
  (cd "${OUTPUT_DIR}" && sha256sum "${ARCHIVE_NAME}" > "${ARCHIVE_NAME}.sha256")
elif command -v shasum >/dev/null 2>&1; then
  (cd "${OUTPUT_DIR}" && shasum -a 256 "${ARCHIVE_NAME}" > "${ARCHIVE_NAME}.sha256")
fi

echo "==> Prebuilt archive ready: ${ARCHIVE_PATH}"
if [ -f "${CHECKSUM_PATH}" ]; then
  cat "${CHECKSUM_PATH}"
fi

if [ -n "${UPLOAD_TO}" ]; then
  echo "==> Uploading prebuilt archive & deploy/rollback/backup helpers to ${UPLOAD_TO} ..."
  scp "${ARCHIVE_PATH}" "${CHECKSUM_PATH}" \
    infra/docker/compose.prod.yml \
    infra/scripts/deploy-prebuilt-remote.sh \
    infra/scripts/rollback-prod.sh \
    infra/scripts/backup-postgres-prod.sh \
    infra/scripts/restore-postgres-prod.sh \
    "${UPLOAD_TO}"
  echo "==> Upload complete."
else
  cat <<EOF

Next steps (zero remote compilation on the 4 GB VPS):
  1. scp "${ARCHIVE_PATH}" "${CHECKSUM_PATH}" infra/docker/compose.prod.yml infra/scripts/deploy-prebuilt-remote.sh infra/scripts/rollback-prod.sh infra/scripts/backup-postgres-prod.sh infra/scripts/restore-postgres-prod.sh <user>@<vps>:/opt/serendipity/
  2. ssh <user>@<vps> "cd /opt/serendipity && IMAGE_TAG=${IMAGE_TAG} bash ./deploy-prebuilt-remote.sh ./${ARCHIVE_NAME}"
EOF
fi
