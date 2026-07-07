#!/bin/bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

ENV_FILE="${ENV_FILE:-${REPO_ROOT}/.env.vm}"
RUNTIME_ENV_FILE="${RUNTIME_ENV_FILE:-${REPO_ROOT}/.env.vm.runtime}"
COMPOSE_FILE="${COMPOSE_FILE:-${REPO_ROOT}/docker-compose.vm.yml}"
DIRECT_UDP_COMPOSE_FILE="${DIRECT_UDP_COMPOSE_FILE:-${REPO_ROOT}/docker-compose.vm.direct-udp.yml}"
MIN_FREE_MB="${MIN_FREE_MB:-4096}"
PRUNE_ON_LOW_DISK="${PRUNE_ON_LOW_DISK:-1}"
TARGET_USE_NO_DEPS="${TARGET_USE_NO_DEPS:-1}"
TARGET_FORCE_RECREATE="${TARGET_FORCE_RECREATE:-1}"
START_STACK_HEALTH_TIMEOUT_SEC="${START_STACK_HEALTH_TIMEOUT_SEC:-180}"
START_STACK_HEALTH_POLL_SEC="${START_STACK_HEALTH_POLL_SEC:-5}"
RUN_FORENSICS_MIGRATIONS="${RUN_FORENSICS_MIGRATIONS:-0}"
MEDIA_MTX_RUNTIME_CONFIG="${REPO_ROOT}/runtime/generated/mediamtx.yml"
declare -a COMPOSE_FILES=()

declare -A PRIMARY_TO_SIDECAR=(
  [web]=web-tls
  [api-gateway-core]=api-gateway-core-tls
  [api-gateway-alerts]=api-gateway-alerts-tls
  [mqtt-bridge]=mqtt-bridge-tls
  [signaling]=signaling-tls
)

declare -A SIDECAR_TO_PRIMARY=(
  [web-tls]=web
  [api-gateway-core-tls]=api-gateway-core
  [api-gateway-alerts-tls]=api-gateway-alerts
  [mqtt-bridge-tls]=mqtt-bridge
  [signaling-tls]=signaling
)

log() {
  echo "[start-stack] $*"
}

read_env_file_value() {
  local key="$1"
  local file="$2"

  if [[ ! -f "$file" ]]; then
    return 0
  fi

  awk -F= -v search_key="$key" '
    $0 ~ /^[[:space:]]*#/ { next }
    index($0, "=") == 0 { next }
    {
      current_key = $1
      sub(/^[[:space:]]+/, "", current_key)
      sub(/[[:space:]]+$/, "", current_key)
      if (current_key == search_key) {
        value = substr($0, index($0, "=") + 1)
        print value
        exit
      }
    }
  ' "$file"
}

get_free_mb() {
  df -Pm "$REPO_ROOT" | awk 'NR==2 { print $4 }'
}

ensure_disk_headroom() {
  local free_mb
  free_mb="$(get_free_mb)"
  if (( free_mb >= MIN_FREE_MB )); then
    log "Free disk: ${free_mb} MB (threshold ${MIN_FREE_MB} MB)"
    return
  fi

  log "Low disk detected: ${free_mb} MB free (threshold ${MIN_FREE_MB} MB)"
  if [[ "$PRUNE_ON_LOW_DISK" != "1" ]]; then
    echo "Refusing to continue with low disk headroom. Set PRUNE_ON_LOW_DISK=1 or free space manually." >&2
    exit 1
  fi

  if ! command -v docker >/dev/null 2>&1; then
    echo "Docker is not installed or not on PATH; cannot prune low-disk artifacts automatically." >&2
    exit 1
  fi

  log "Running docker builder/image prune to recover disk before compose build"
  docker builder prune -af
  docker image prune -af

  free_mb="$(get_free_mb)"
  if (( free_mb < MIN_FREE_MB )); then
    echo "Insufficient disk after prune: ${free_mb} MB free (need ${MIN_FREE_MB} MB)." >&2
    exit 1
  fi

  log "Disk recovered to ${free_mb} MB free"
}

build_target_services() {
  local normalized raw_service primary sidecar
  declare -A seen=()
  local -a raw_services=()
  local -a expanded_services=()

  normalized="${TARGET_SERVICES//,/ }"
  read -r -a raw_services <<< "$normalized"
  if [[ "${#raw_services[@]}" -eq 0 ]]; then
    echo "TARGET_SERVICES was set but no services were provided." >&2
    exit 1
  fi

  for raw_service in "${raw_services[@]}"; do
    [[ -n "$raw_service" ]] || continue

    primary="$raw_service"
    sidecar="${PRIMARY_TO_SIDECAR[$raw_service]:-}"

    if [[ -n "${SIDECAR_TO_PRIMARY[$raw_service]:-}" ]]; then
      primary="${SIDECAR_TO_PRIMARY[$raw_service]}"
      sidecar="$raw_service"
    fi

    if [[ -z "${seen[$primary]:-}" ]]; then
      expanded_services+=("$primary")
      seen[$primary]=1
    fi

    if [[ -n "$sidecar" && -z "${seen[$sidecar]:-}" ]]; then
      expanded_services+=("$sidecar")
      seen[$sidecar]=1
    fi
  done

  if [[ "${#expanded_services[@]}" -eq 0 ]]; then
    echo "TARGET_SERVICES expansion produced no services." >&2
    exit 1
  fi

  printf '%s\n' "${expanded_services[@]}"
}

compose() {
  local -a file_args=()
  local compose_file
  for compose_file in "${COMPOSE_FILES[@]}"; do
    file_args+=(-f "$compose_file")
  done
  COMPOSE_ENV_FILE="$RUNTIME_ENV_FILE" docker compose "${file_args[@]}" --env-file "$RUNTIME_ENV_FILE" "$@"
}

build_compose_files() {
  local mode
  mode="$(read_env_file_value WEBRTC_MEDIA_MODE "$RUNTIME_ENV_FILE" | tr '[:upper:]' '[:lower:]')"
  mode="${mode:-turn_only}"
  COMPOSE_FILES=("$COMPOSE_FILE")

  case "$mode" in
    turn_only)
      log "WebRTC media mode: turn_only; MediaMTX UDP publish is not exposed"
      ;;
    direct_udp|hybrid)
      if [[ ! -f "$DIRECT_UDP_COMPOSE_FILE" ]]; then
        echo "WEBRTC_MEDIA_MODE=$mode requires compose override $DIRECT_UDP_COMPOSE_FILE" >&2
        exit 1
      fi
      COMPOSE_FILES+=("$DIRECT_UDP_COMPOSE_FILE")
      log "WebRTC media mode: $mode; enabling MediaMTX UDP compose override"
      ;;
    *)
      echo "Invalid WEBRTC_MEDIA_MODE '$mode'. Use turn_only, direct_udp, or hybrid." >&2
      exit 1
      ;;
  esac
}

has_target_service() {
  local wanted="$1"
  local service

  for service in "${target_services[@]}"; do
    if [[ "$service" == "$wanted" ]]; then
      return 0
    fi
  done

  return 1
}

service_expectation() {
  case "$1" in
    topology-service|api-gateway-core|api-gateway-alerts|runtime-config-refresher|mqtt|keycloak|redis-auth)
      echo "healthy"
      ;;
    *)
      echo "running"
      ;;
  esac
}

wait_for_service() {
  local service="$1"
  local expectation="$2"
  local deadline=$(( $(date +%s) + START_STACK_HEALTH_TIMEOUT_SEC ))
  local container_id=""
  local state_info=""
  local status=""
  local health=""

  while (( $(date +%s) < deadline )); do
    container_id="$(compose ps -q "$service" | tail -n 1)"
    if [[ -n "$container_id" ]]; then
      state_info="$(docker inspect --format '{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$container_id" 2>/dev/null || true)"
      status="${state_info%%|*}"
      health="${state_info#*|}"

      case "$status" in
        created|exited|dead|removing)
          echo "Service $service entered terminal state '$status' (health '$health')." >&2
          return 1
          ;;
      esac

      if [[ "$expectation" == "healthy" ]]; then
        if [[ "$status" == "running" && "$health" == "healthy" ]]; then
          log "Verified $service is running and healthy"
          return 0
        fi
      elif [[ "$status" == "running" ]]; then
        if [[ "$health" != "unhealthy" ]]; then
          log "Verified $service is running"
          return 0
        fi
      fi
    fi

    sleep "$START_STACK_HEALTH_POLL_SEC"
  done

  if [[ -z "$container_id" ]]; then
    echo "Timed out waiting for service $service to appear in docker compose." >&2
  else
    echo "Timed out waiting for service $service to reach '$expectation' (last state '$status', health '$health')." >&2
  fi
  return 1
}

verify_services() {
  local -a services=("$@")
  local service expectation

  for service in "${services[@]}"; do
    expectation="$(service_expectation "$service")"
    wait_for_service "$service" "$expectation"
  done
}

ensure_target_dependencies() {
  if [[ -z "${TARGET_SERVICES:-}" ]]; then
    return
  fi

  if has_target_service redis-auth || has_target_service web; then
    log "Ensuring internal HTTP PKI includes auth Redis certificates"
    compose up --force-recreate internal-http-pki-init
  fi

  if has_target_service web && ! has_target_service redis-auth; then
    log "Ensuring redis-auth is running before targeted web deploy"
    compose up -d redis-auth
    wait_for_service redis-auth healthy
  fi
}

run_forensics_migrations() {
  log "Preparing forensics-db for migration run"
  compose up -d forensics-db
  wait_for_service forensics-db healthy

  log "Running forensics migrations via forensics-migrate"
  compose run --rm --no-deps forensics-migrate
}

check_gateway_dependency_logs() {
  local should_check=0
  if [[ -z "${TARGET_SERVICES:-}" ]]; then
    should_check=1
  else
    local service
    for service in "${target_services[@]}"; do
      if [[ "$service" == "api-gateway-core" || "$service" == "topology-service" ]]; then
        should_check=1
        break
      fi
    done
  fi

  if [[ "$should_check" != "1" ]]; then
    return
  fi

  local recent_logs
  recent_logs="$(compose logs --no-color --tail 200 api-gateway-core 2>/dev/null || true)"
  if grep -Fq 'ENOTFOUND topology-service' <<< "$recent_logs"; then
    echo "api-gateway-core logs still show 'ENOTFOUND topology-service' after restart." >&2
    return 1
  fi
}

configure_tailnet_services() {
  local script_path="${REPO_ROOT}/scripts/configure-hub-tailnet-services.sh"
  if [[ ! -x "$script_path" && ! -f "$script_path" ]]; then
    log "Tailnet forwarding script not found; skipping Tailnet service configuration"
    return
  fi

  if ! command -v tailscale >/dev/null 2>&1; then
    log "tailscale not installed on this host; skipping Tailnet service configuration"
    return
  fi

  log "Applying Tailnet service forwards"
  TS_ENABLE_MQTT_FORWARD="$(read_env_file_value TS_ENABLE_MQTT_FORWARD "$RUNTIME_ENV_FILE")" \
  TS_MQTT_PORT="$(read_env_file_value TS_MQTT_PORT "$RUNTIME_ENV_FILE")" \
  TS_MQTT_TARGET="$(read_env_file_value TS_MQTT_TARGET "$RUNTIME_ENV_FILE")" \
  TS_ENABLE_RTSP_FORWARD="$(read_env_file_value TS_ENABLE_RTSP_FORWARD "$RUNTIME_ENV_FILE")" \
  TS_RTSP_PORT="$(read_env_file_value TS_RTSP_PORT "$RUNTIME_ENV_FILE")" \
  TS_RTSP_TARGET="$(read_env_file_value TS_RTSP_TARGET "$RUNTIME_ENV_FILE")" \
  TS_ENABLE_REDIS_FORWARD="$(read_env_file_value TS_ENABLE_REDIS_FORWARD "$RUNTIME_ENV_FILE")" \
  TS_REDIS_PORT="$(read_env_file_value TS_REDIS_PORT "$RUNTIME_ENV_FILE")" \
  TS_REDIS_TARGET="$(read_env_file_value TS_REDIS_TARGET "$RUNTIME_ENV_FILE")" \
  KEYCLOAK_ADMIN_PUBLIC_HOST="$(read_env_file_value KEYCLOAK_ADMIN_PUBLIC_HOST "$RUNTIME_ENV_FILE")" \
  bash "$script_path"
}

"${SCRIPT_DIR}/render-runtime-env.sh" "$ENV_FILE" "$RUNTIME_ENV_FILE"
python3 "${SCRIPT_DIR}/render-mediamtx-config.py" "$RUNTIME_ENV_FILE" "$MEDIA_MTX_RUNTIME_CONFIG"
build_compose_files
ensure_disk_headroom

compose_args=(up -d)
if [[ "${NO_BUILD:-0}" != "1" ]]; then
  compose_args+=(--build)
fi

target_services=()
if [[ -n "${TARGET_SERVICES:-}" ]]; then
  while IFS= read -r service; do
    [[ -n "$service" ]] && target_services+=("$service")
  done < <(build_target_services)

  if [[ "$TARGET_USE_NO_DEPS" == "1" ]]; then
    compose_args+=(--no-deps)
  fi
  if [[ "$TARGET_FORCE_RECREATE" == "1" ]]; then
    compose_args+=(--force-recreate)
  fi

  compose_args+=("${target_services[@]}")
  log "Targeted deploy services: ${target_services[*]}"
  ensure_target_dependencies
fi

if [[ "$RUN_FORENSICS_MIGRATIONS" == "1" ]]; then
  if [[ -z "${TARGET_SERVICES:-}" ]] || has_target_service forensics-db || has_target_service forensics-service; then
    run_forensics_migrations
  else
    log "RUN_FORENSICS_MIGRATIONS=1 was set, but this deploy does not target forensics-db or forensics-service; skipping forensics migrations"
  fi
fi

compose "${compose_args[@]}"

verification_services=()
if [[ -n "${TARGET_SERVICES:-}" ]]; then
  verification_services=("${target_services[@]}")
else
  verification_services=(
    topology-service
    api-gateway-core
    api-gateway-alerts
    runtime-config-refresher
    mqtt
    live-transcoder
    keycloak
  )
fi

verify_services "${verification_services[@]}"
check_gateway_dependency_logs
configure_tailnet_services
