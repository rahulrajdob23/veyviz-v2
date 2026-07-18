#!/usr/bin/env bash

set -euo pipefail

TENANT_ID=""
AGENT_ID=""
CAMERAS=""
MEDIA_HOST=""
MEDIA_PORT="8554"
SERVICE_NAME="veyviz-connector"
DURATION_SECONDS="300"
INTERVAL_SECONDS="5"
CONNECT_TIMEOUT_SECONDS="3"
OUTPUT=""

usage() {
  cat <<'EOF'
Usage: diagnose-stream-continuity.sh --tenant TENANT --agent AGENT --cameras cam-01,cam-02
  --media-host HOST [--media-port 8554] [--service-name veyviz-connector]
  [--duration-seconds 300] [--interval-seconds 5] [--output proof.json]

Collects sanitized continuity and resource evidence for SD and HD_AI publishers.
It never emits process command lines, credentials, tickets, URLs, or raw journal messages.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --tenant) TENANT_ID="${2:-}"; shift 2 ;;
    --agent) AGENT_ID="${2:-}"; shift 2 ;;
    --cameras) CAMERAS="${2:-}"; shift 2 ;;
    --media-host) MEDIA_HOST="${2:-}"; shift 2 ;;
    --media-port) MEDIA_PORT="${2:-}"; shift 2 ;;
    --service-name) SERVICE_NAME="${2:-}"; shift 2 ;;
    --duration-seconds) DURATION_SECONDS="${2:-}"; shift 2 ;;
    --interval-seconds) INTERVAL_SECONDS="${2:-}"; shift 2 ;;
    --connect-timeout-seconds) CONNECT_TIMEOUT_SECONDS="${2:-}"; shift 2 ;;
    --output) OUTPUT="${2:-}"; shift 2 ;;
    --help|-h) usage; exit 0 ;;
    *) printf 'Unknown argument: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done

if [[ -z "$TENANT_ID" || -z "$AGENT_ID" || -z "$CAMERAS" || -z "$MEDIA_HOST" ]]; then
  usage >&2
  exit 2
fi

for number in "$MEDIA_PORT" "$DURATION_SECONDS" "$INTERVAL_SECONDS" "$CONNECT_TIMEOUT_SECONDS"; do
  if ! [[ "$number" =~ ^[0-9]+$ ]]; then
    printf 'Numeric options must contain non-negative integers.\n' >&2
    exit 2
  fi
done

if ! command -v python3 >/dev/null 2>&1; then
  printf 'python3 is required to emit safe JSON evidence.\n' >&2
  exit 2
fi

TMP_DIR="$(mktemp -d)"
SAMPLES_FILE="$TMP_DIR/samples.tsv"
RESOURCES_FILE="$TMP_DIR/resources.tsv"
trap 'rm -rf "$TMP_DIR"' EXIT
touch "$SAMPLES_FILE" "$RESOURCES_FILE"

STARTED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
START_EPOCH="$(date +%s)"
DEADLINE=$((START_EPOCH + DURATION_SECONDS))
FIRST_PASS=1

read_temperature_c() {
  if command -v vcgencmd >/dev/null 2>&1; then
    vcgencmd measure_temp 2>/dev/null | sed -n "s/[^0-9]*\([0-9][0-9]*\(\.[0-9][0-9]*\)\?\).*/\1/p"
  elif [[ -r /sys/class/thermal/thermal_zone0/temp ]]; then
    awk '{ printf "%.1f", $1 / 1000 }' /sys/class/thermal/thermal_zone0/temp
  else
    printf 'null'
  fi
}

read_throttled() {
  if command -v vcgencmd >/dev/null 2>&1; then
    vcgencmd get_throttled 2>/dev/null | sed -n 's/.*=//p'
  else
    printf 'unknown'
  fi
}

tcp_status() {
  set +e
  timeout "$CONNECT_TIMEOUT_SECONDS" bash -c "</dev/tcp/${MEDIA_HOST}/${MEDIA_PORT}" >/dev/null 2>&1
  local result=$?
  set -e
  if [[ $result -eq 0 ]]; then
    printf 'success'
  elif [[ $result -eq 124 ]]; then
    printf 'timeout'
  else
    printf 'media_server_unavailable'
  fi
}

safe_journal_counts() {
  local camera_id="$1"
  local variant="$2"
  local logs=""
  if command -v journalctl >/dev/null 2>&1; then
    logs="$(journalctl -u "$SERVICE_NAME" --since "-${INTERVAL_SECONDS} seconds" --no-pager 2>/dev/null || true)"
  fi
  local scoped=""
  scoped="$(printf '%s\n' "$logs" | grep -F "$camera_id" | grep -F "$variant" || true)"
  local auth_count ticket_count disconnect_count
  auth_count="$(printf '%s\n' "$scoped" | grep -Eic 'unauthor|forbidden|auth[_ -]?fail|scope[_ -]?fail' || true)"
  ticket_count="$(printf '%s\n' "$scoped" | grep -Eic 'ticket[_ -]?fail|ticket[_ -]?reject|invalid ticket' || true)"
  disconnect_count="$(printf '%s\n' "$scoped" | grep -Eic 'end of file|\bEOF\b|connection reset|broken pipe|disconnect|source offline' || true)"
  printf '%s\t%s\t%s' "$auth_count" "$ticket_count" "$disconnect_count"
}

classify_path() {
  local connection="$1"
  local process_count="$2"
  local auth_count="$3"
  local ticket_count="$4"
  local disconnect_count="$5"
  if (( auth_count > 0 )); then printf 'auth_failed'; return; fi
  if (( ticket_count > 0 )); then printf 'ticket_failed'; return; fi
  if [[ "$connection" == "timeout" ]]; then printf 'timeout'; return; fi
  if [[ "$connection" != "success" ]]; then printf 'media_server_unavailable'; return; fi
  if (( process_count == 0 )); then printf 'publisher_absent'; return; fi
  if (( disconnect_count > 0 )); then printf 'stream_source_offline'; return; fi
  printf 'success'
}

while (( FIRST_PASS == 1 || $(date +%s) < DEADLINE )); do
  FIRST_PASS=0
  SAMPLE_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  CONNECTION_STATUS="$(tcp_status)"
  LOAD_1="$(awk '{ print $1 }' /proc/loadavg 2>/dev/null || printf 'null')"
  MEM_AVAILABLE_KIB="$(awk '/MemAvailable:/ { print $2 }' /proc/meminfo 2>/dev/null || printf 'null')"
  DISK_USED_PERCENT="$(df -P / 2>/dev/null | awk 'NR==2 { value=$(NF-1); gsub(/%/, "", value); print value }')"
  TEMPERATURE_C="$(read_temperature_c)"
  THROTTLED="$(read_throttled)"
  RX_BYTES="$(awk -F'[: ]+' 'NR>2 { sum += $3 } END { print sum + 0 }' /proc/net/dev 2>/dev/null || printf '0')"
  TX_BYTES="$(awk -F'[: ]+' 'NR>2 { sum += $11 } END { print sum + 0 }' /proc/net/dev 2>/dev/null || printf '0')"
  printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' \
    "$SAMPLE_AT" "$LOAD_1" "$MEM_AVAILABLE_KIB" "$DISK_USED_PERCENT" \
    "$TEMPERATURE_C" "$THROTTLED" "$RX_BYTES" "$TX_BYTES" >> "$RESOURCES_FILE"

  IFS=',' read -r -a CAMERA_LIST <<< "$CAMERAS"
  for camera_raw in "${CAMERA_LIST[@]}"; do
    CAMERA_ID="$(printf '%s' "$camera_raw" | xargs)"
    [[ -z "$CAMERA_ID" ]] && continue
    for VARIANT in sd hd_ai; do
      PROCESS_COUNT="$(pgrep -fc -- "${CAMERA_ID}.*${VARIANT}|${VARIANT}.*${CAMERA_ID}" 2>/dev/null || true)"
      IFS=$'\t' read -r AUTH_COUNT TICKET_COUNT DISCONNECT_COUNT \
        <<< "$(safe_journal_counts "$CAMERA_ID" "$VARIANT")"
      STATUS="$(classify_path "$CONNECTION_STATUS" "${PROCESS_COUNT:-0}" "${AUTH_COUNT:-0}" "${TICKET_COUNT:-0}" "${DISCONNECT_COUNT:-0}")"
      PATH_VALUE="tenants/${TENANT_ID}/agents/${AGENT_ID}/${CAMERA_ID}/${VARIANT}"
      printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' \
        "$SAMPLE_AT" "$CAMERA_ID" "$VARIANT" "$PATH_VALUE" "$STATUS" \
        "${PROCESS_COUNT:-0}" "${DISCONNECT_COUNT:-0}" "$CONNECTION_STATUS" >> "$SAMPLES_FILE"
    done
  done

  NOW_EPOCH="$(date +%s)"
  (( NOW_EPOCH >= DEADLINE )) && break
  REMAINING=$((DEADLINE - NOW_EPOCH))
  SLEEP_FOR="$INTERVAL_SECONDS"
  (( SLEEP_FOR > REMAINING )) && SLEEP_FOR="$REMAINING"
  sleep "$SLEEP_FOR"
done

FINISHED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

python3 - "$SAMPLES_FILE" "$RESOURCES_FILE" "$OUTPUT" "$STARTED_AT" "$FINISHED_AT" \
  "$TENANT_ID" "$AGENT_ID" "$DURATION_SECONDS" "$INTERVAL_SECONDS" <<'PY'
import json
import pathlib
import sys

samples_path, resources_path, output, started_at, finished_at, tenant_id, agent_id, duration, interval = sys.argv[1:]

streams = {}
for line in pathlib.Path(samples_path).read_text(encoding="utf-8").splitlines():
    sampled_at, camera_id, variant, path, status, process_count, disconnect_count, connection = line.split("\t")
    key = (camera_id, variant, path)
    stream = streams.setdefault(key, {"samples": [], "counts": {}})
    stream["samples"].append({
        "sampledAt": sampled_at,
        "status": status,
        "publisherProcessCount": int(process_count),
        "recentDisconnectCount": int(disconnect_count),
        "mediaEndpointStatus": connection,
    })
    stream["counts"][status] = stream["counts"].get(status, 0) + 1

stream_rows = []
for (camera_id, variant, path), value in sorted(streams.items()):
    samples = value["samples"]
    success_count = sum(1 for sample in samples if sample["status"] == "success")
    last_failure = next((sample["status"] for sample in reversed(samples) if sample["status"] != "success"), "success")
    stream_rows.append({
        "tenantId": tenant_id,
        "agentId": agent_id,
        "cameraId": camera_id,
        "variant": variant,
        "path": path,
        "finalStatus": "success" if success_count == len(samples) else last_failure,
        "sampleCount": len(samples),
        "successCount": success_count,
        "availabilityPercent": round((success_count / len(samples)) * 100, 2) if samples else 0,
        "counts": value["counts"],
        "samples": samples,
    })

resources = []
def safe_int(value):
    try:
        return int(value) if value not in ("", "null") else None
    except ValueError:
        return None

def safe_float(value):
    try:
        return float(value) if value not in ("", "null") else None
    except ValueError:
        return None

for line in pathlib.Path(resources_path).read_text(encoding="utf-8").splitlines():
    sampled_at, load_1, mem_kib, disk_pct, temp_c, throttled, rx_bytes, tx_bytes = line.split("\t")
    resources.append({
        "sampledAt": sampled_at,
        "load1": safe_float(load_1),
        "memoryAvailableKiB": safe_int(mem_kib),
        "diskUsedPercent": safe_int(disk_pct),
        "temperatureC": safe_float(temp_c),
        "throttledFlags": throttled,
        "networkRxBytes": safe_int(rx_bytes),
        "networkTxBytes": safe_int(tx_bytes),
    })

artifact = {
    "schemaVersion": "veyviz.edge-stream-continuity.v1",
    "startedAt": started_at,
    "finishedAt": finished_at,
    "requestedDurationSeconds": int(duration),
    "intervalSeconds": int(interval),
    "tenantId": tenant_id,
    "agentId": agent_id,
    "secretMaterialCaptured": False,
    "rawProcessCommandsCaptured": False,
    "rawJournalMessagesCaptured": False,
    "streams": stream_rows,
    "resources": resources,
    "passed": bool(stream_rows) and all(row["finalStatus"] == "success" for row in stream_rows),
}

rendered = json.dumps(artifact, indent=2) + "\n"
if output:
    target = pathlib.Path(output)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(rendered, encoding="utf-8")
else:
    sys.stdout.write(rendered)
PY
