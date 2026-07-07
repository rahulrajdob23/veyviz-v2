#!/usr/bin/env bash
set -euo pipefail

TS_RESET_CONFIG="${TS_RESET_CONFIG:-1}"

TS_ENABLE_MQTT_FORWARD="${TS_ENABLE_MQTT_FORWARD:-1}"
TS_MQTT_PORT="${TS_MQTT_PORT:-8883}"
TS_MQTT_TARGET="${TS_MQTT_TARGET:-127.0.0.1:8883}"

TS_ENABLE_RTSP_FORWARD="${TS_ENABLE_RTSP_FORWARD:-1}"
TS_RTSP_PORT="${TS_RTSP_PORT:-8554}"
TS_RTSP_TARGET="${TS_RTSP_TARGET:-127.0.0.1:8554}"

TS_ENABLE_REDIS_FORWARD="${TS_ENABLE_REDIS_FORWARD:-1}"
TS_REDIS_PORT="${TS_REDIS_PORT:-16379}"
TS_REDIS_TARGET="${TS_REDIS_TARGET:-127.0.0.1:16379}"

KEYCLOAK_ADMIN_PUBLIC_HOST="${KEYCLOAK_ADMIN_PUBLIC_HOST:-}"
TAILSCALE_IP4="$(tailscale ip -4 2>/dev/null | head -n 1 || true)"

if ! command -v tailscale >/dev/null 2>&1; then
  echo "tailscale is required." >&2
  exit 1
fi

TAILSCALE_CMD=(tailscale)
if command -v sudo >/dev/null 2>&1 && sudo -n tailscale status >/dev/null 2>&1; then
  TAILSCALE_CMD=(sudo tailscale)
fi

if [[ "$TS_RESET_CONFIG" == "1" ]]; then
  echo "Resetting existing tailscale serve config so public :443 stays owned by Caddy..."
  "${TAILSCALE_CMD[@]}" serve reset >/dev/null 2>&1 || true
fi

if [[ "$TS_ENABLE_MQTT_FORWARD" == "1" ]]; then
  echo "Configuring Tailnet MQTT forwarding on tcp:${TS_MQTT_PORT} -> ${TS_MQTT_TARGET}"
  "${TAILSCALE_CMD[@]}" serve --bg --tcp="${TS_MQTT_PORT}" "tcp://${TS_MQTT_TARGET}" >/dev/null
fi

if [[ "$TS_ENABLE_RTSP_FORWARD" == "1" ]]; then
  echo "Configuring Tailnet RTSP forwarding on tcp:${TS_RTSP_PORT} -> ${TS_RTSP_TARGET}"
  "${TAILSCALE_CMD[@]}" serve --bg --tcp="${TS_RTSP_PORT}" "tcp://${TS_RTSP_TARGET}" >/dev/null
fi

if [[ "$TS_ENABLE_REDIS_FORWARD" == "1" ]]; then
  echo "Configuring Tailnet Redis forwarding on tcp:${TS_REDIS_PORT} -> ${TS_REDIS_TARGET}"
  "${TAILSCALE_CMD[@]}" serve --bg --tcp="${TS_REDIS_PORT}" "tcp://${TS_REDIS_TARGET}" >/dev/null
fi

echo ""
echo "Approved Tailnet forwarding is active."
echo "Do not configure 'tailscale serve' HTTPS for Keycloak admin."
echo "Keycloak admin must be served directly by the main Caddy listener on :443"
echo "using KEYCLOAK_ADMIN_PUBLIC_HOST and Caddy's tailscale certificate integration."

if [[ -n "$KEYCLOAK_ADMIN_PUBLIC_HOST" && -n "$TAILSCALE_IP4" ]] && command -v curl >/dev/null 2>&1; then
  echo ""
  echo "Validating Keycloak admin host through Caddy on the Tailnet IP..."
  curl -skI --resolve "${KEYCLOAK_ADMIN_PUBLIC_HOST}:443:${TAILSCALE_IP4}" \
    "https://${KEYCLOAK_ADMIN_PUBLIC_HOST}/" | sed -n '1,8p'
fi

echo ""
"${TAILSCALE_CMD[@]}" serve status
