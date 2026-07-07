#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [[ -z "${TS_AUTHKEY:-}" ]]; then
  echo "TS_AUTHKEY is required."
  exit 1
fi

if [[ -z "${TS_HOSTNAME:-}" ]]; then
  echo "TS_HOSTNAME is required."
  exit 1
fi

TS_TAG="${TS_TAG:-tag:veyviz-hub}"
TS_CONFIGURE_SERVICES="${TS_CONFIGURE_SERVICES:-1}"

if ! command -v tailscale >/dev/null 2>&1; then
  curl -fsSL https://tailscale.com/install.sh | sh
fi

systemctl enable tailscaled
systemctl restart tailscaled

tailscale up \
  --auth-key="${TS_AUTHKEY}" \
  --hostname="${TS_HOSTNAME}" \
  --advertise-tags="${TS_TAG}"

tailscale status

TS_DNS_NAME="$(tailscale status --json 2>/dev/null | python3 - <<'PY'
import json, sys
try:
    data = json.load(sys.stdin)
    dns = ((data.get("Self") or {}).get("DNSName") or "").rstrip(".")
    print(dns)
except Exception:
    print("")
PY
)"

TS_IP4="$(tailscale ip -4 2>/dev/null | head -n 1 || true)"

echo "Hub joined to tailnet."
if [[ -n "$TS_DNS_NAME" ]]; then
  echo "MagicDNS hostname: $TS_DNS_NAME"
  echo "Before using https://$TS_DNS_NAME/... in a browser, enable Tailscale DNS -> HTTPS Certificates in the admin console."
  echo "Set these production env values:"
  echo "  KEYCLOAK_ADMIN_PUBLIC_HOST=$TS_DNS_NAME"
  echo "  KEYCLOAK_ADMIN_ALLOWED_IPS=100.64.0.0/10 fd7a:115c:a1e0::/48 127.0.0.1/32 ::1/128"
fi
if [[ -n "$TS_IP4" ]]; then
  echo "Tailscale IPv4: $TS_IP4"
fi

if [[ "$TS_CONFIGURE_SERVICES" == "1" ]]; then
  echo ""
  echo "Applying approved Tailnet forwarding rules..."
  echo "  - tcp://<tailnet-host>:8883 -> 127.0.0.1:8883"
  echo "  - tcp://<tailnet-host>:8554 -> 127.0.0.1:8554"
  echo "  - tcp://<tailnet-host>:16379 -> 127.0.0.1:16379"
  echo "  - no tailscale HTTPS serve for Keycloak admin"
  KEYCLOAK_ADMIN_PUBLIC_HOST="${TS_DNS_NAME:-}" \
    "${SCRIPT_DIR}/configure-hub-tailnet-services.sh"
fi
