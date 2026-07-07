#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="${1:-$PWD}"
ENV_FILE="${2:-$REPO_ROOT/.env.vm.runtime}"
MONGO_CONTAINER="${MONGO_CONTAINER:-veyviz-hub-mongo-1}"
REDIS_CONTAINER="${REDIS_CONTAINER:-veyviz-hub-redis-1}"

CAMERA_ID="${CAMERA_ID:-qa-cam-370919}"
AGENT_ID="${AGENT_ID:-qa-agent-370919}"
TENANT_ID="${TENANT_ID:-demo}"
ZONE_ID="${ZONE_ID:-qa-zone-1}"
ZONE_NAME="${ZONE_NAME:-QA Zone}"
PEOPLE_COUNT="${PEOPLE_COUNT:-20}"
FPS="${FPS:-15}"
ALERTS_LAST_MIN="${ALERTS_LAST_MIN:-1}"

if [[ ! -f "$ENV_FILE" ]]; then
  echo "runtime env file not found: $ENV_FILE" >&2
  exit 1
fi

REDIS_PASSWORD="$(awk -F= '/^REDIS_PASSWORD=/{print substr($0, index($0,$2)); exit}' "$ENV_FILE")"
if [[ -z "$REDIS_PASSWORD" ]]; then
  echo "REDIS_PASSWORD missing in $ENV_FILE" >&2
  exit 1
fi

NOW_MS="$(date +%s%3N)"

MONGO_JS="$(mktemp)"
cat >"$MONGO_JS" <<EOF
db.live_states.updateOne(
  { cameraId: "${CAMERA_ID}" },
  {
    \$set: {
      tenantId: "${TENANT_ID}",
      status: "online",
      fps: ${FPS},
      alertsInLastMin: ${ALERTS_LAST_MIN},
      updatedAt: ${NOW_MS}
    }
  },
  { upsert: true }
);

db.heartbeats.insertOne({
  tenantId: "${TENANT_ID}",
  agentId: "${AGENT_ID}",
  ts: ${NOW_MS},
  tsDate: new Date(${NOW_MS}),
  deviceId: "${CAMERA_ID}",
  live: {
    camerasOnline: 1,
    status: "online"
  }
});
EOF

docker cp "$MONGO_JS" "${MONGO_CONTAINER}:/tmp/seed-qa-runtime.js"
docker exec "$MONGO_CONTAINER" mongosh veyviz --quiet /tmp/seed-qa-runtime.js >/dev/null
rm -f "$MONGO_JS"

META="$(printf '{"kind":"occupancy","agent_id":"%s","cam_index":"%s","people_count":%s,"video_ts_ms":%s,"zone_id":"%s","zones_now":"%s"}' \
  "$AGENT_ID" "$CAMERA_ID" "$PEOPLE_COUNT" "$NOW_MS" "$ZONE_ID" "$ZONE_NAME")"

docker exec "$REDIS_CONTAINER" redis-cli -a "$REDIS_PASSWORD" XADD img:stream '*' meta "$META" >/dev/null

echo "Seeded runtime telemetry for ${AGENT_ID}/${CAMERA_ID} at ${NOW_MS}"
