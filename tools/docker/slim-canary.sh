#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "usage: $0 <target-image> [slim-image-tag]" >&2
  exit 1
fi

TARGET_IMAGE="$1"
SLIM_IMAGE="${2:-${TARGET_IMAGE%:*}:slim-canary}"

if ! command -v docker-slim >/dev/null 2>&1; then
  echo "docker-slim is required on PATH" >&2
  exit 1
fi

echo "Running docker-slim on ${TARGET_IMAGE} -> ${SLIM_IMAGE}"
docker-slim build \
  --target "${TARGET_IMAGE}" \
  --tag "${SLIM_IMAGE}" \
  --http-probe-off

echo "Slim canary image created: ${SLIM_IMAGE}"
