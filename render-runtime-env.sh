#!/bin/bash
set -euo pipefail

BASE_ENV_FILE="${1:-.env.vm}"
OUTPUT_ENV_FILE="${2:-.env.vm.runtime}"

if [[ ! -f "$BASE_ENV_FILE" ]]; then
  echo "base env file not found: $BASE_ENV_FILE" >&2
  exit 1
fi

trim() {
  local value="$1"
  value="${value#"${value%%[![:space:]]*}"}"
  value="${value%"${value##*[![:space:]]}"}"
  printf '%s' "$value"
}

normalize_space_separated_list() {
  local value="$1"
  value="${value//,/ }"
  value="$(printf '%s' "$value" | tr -s ' ')"
  value="$(trim "$value")"
  printf '%s' "$value"
}

declare -A BASE_ENV=()
declare -A SECRET_MAP=()
ordered_keys=()

while IFS= read -r raw_line || [[ -n "$raw_line" ]]; do
  line="${raw_line%$'\r'}"
  if [[ -z "$line" || "$line" =~ ^[[:space:]]*# ]]; then
    continue
  fi
  if [[ "$line" != *=* ]]; then
    continue
  fi
  key="$(trim "${line%%=*}")"
  value="${line#*=}"
  BASE_ENV["$key"]="$value"
  ordered_keys+=("$key")
  if [[ "$key" == GCP_SECRET_* ]]; then
    target_key="${key#GCP_SECRET_}"
    target_key="$(trim "$target_key")"
    secret_name="$(trim "$value")"
    if [[ -n "$target_key" && -n "$secret_name" ]]; then
      SECRET_MAP["$target_key"]="$secret_name"
    fi
  fi
done < "$BASE_ENV_FILE"

default_project_id="$(
  curl -fsS -H 'Metadata-Flavor: Google' \
    http://metadata.google.internal/computeMetadata/v1/project/project-id 2>/dev/null || true
)"
PROJECT_ID="$(trim "${BASE_ENV[GCP_PROJECT_ID]:-${default_project_id:-}}")"

if [[ -z "$PROJECT_ID" ]] && command -v gcloud >/dev/null 2>&1; then
  PROJECT_ID="$(trim "$(gcloud config get-value project 2>/dev/null || true)")"
fi

if [[ -z "$PROJECT_ID" ]]; then
  echo "GCP project id is required. Set GCP_PROJECT_ID in $BASE_ENV_FILE or run on GCE with metadata access." >&2
  exit 1
fi

DEFAULT_SECRET_PREFIX="$(trim "${BASE_ENV[GCP_SECRET_PREFIX]:-veyviz-prod}")"

declare -A DEFAULT_SECRET_NAMES=(
  [INTERNAL_SERVICE_TOKEN]="${DEFAULT_SECRET_PREFIX}-internal-service-token"
  [METRICS_INTERNAL_TOKEN]="${DEFAULT_SECRET_PREFIX}-metrics-internal-token"
  [MEDIA_MTX_PUBLISH_PASS]="${DEFAULT_SECRET_PREFIX}-mediamtx-publish-pass"
  [MEDIA_MTX_READ_PASS]="${DEFAULT_SECRET_PREFIX}-mediamtx-read-pass"
  [KEYCLOAK_ADMIN_BASIC_AUTH_HASH]="${DEFAULT_SECRET_PREFIX}-idp-admin-basic-auth-hash"
  [LOKI_BASIC_AUTH_HASH]="${DEFAULT_SECRET_PREFIX}-loki-basic-auth-hash"
)

for default_key in "${!DEFAULT_SECRET_NAMES[@]}"; do
  if [[ -z "${SECRET_MAP[$default_key]:-}" ]]; then
    SECRET_MAP["$default_key"]="${DEFAULT_SECRET_NAMES[$default_key]}"
  fi
done

metadata_token="$(
  curl -fsS -H 'Metadata-Flavor: Google' \
    http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token 2>/dev/null |
    jq -r '.access_token // empty' 2>/dev/null || true
)"

fetch_secret_value() {
  local target_key="$1"
  local secret_name="$2"
  local secret_value=""

  if [[ -n "$metadata_token" ]]; then
    secret_value="$(
      curl -fsS \
        -H "Authorization: Bearer $metadata_token" \
        "https://secretmanager.googleapis.com/v1/projects/${PROJECT_ID}/secrets/${secret_name}/versions/latest:access" |
        jq -r '.payload.data // empty' |
        base64 --decode
    )"
  elif command -v gcloud >/dev/null 2>&1; then
    secret_value="$(gcloud secrets versions access latest --secret="$secret_name" --project="$PROJECT_ID")"
  else
    echo "Neither metadata server nor gcloud is available to fetch required secret $target_key ($secret_name)." >&2
    exit 1
  fi

  if [[ -z "$secret_value" ]]; then
    echo "Required secret $target_key ($secret_name) is missing or empty." >&2
    exit 1
  fi

  printf '%s' "$secret_value"
}

declare -A RUNTIME_OVERRIDES=()
for target_key in "${!SECRET_MAP[@]}"; do
  RUNTIME_OVERRIDES["$target_key"]="$(fetch_secret_value "$target_key" "${SECRET_MAP[$target_key]}")"
done

trusted_proxy_value="$(trim "${BASE_ENV[API_TRUSTED_PROXY_CIDRS]:-}")"
if [[ -z "$trusted_proxy_value" ]]; then
  docker_proxy_cidr="$(trim "${BASE_ENV[TRUSTED_PROXY_DOCKER_CIDR]:-172.30.0.0/24}")"
  trusted_proxy_value="127.0.0.1/32,::1/128,${docker_proxy_cidr}"
fi
RUNTIME_OVERRIDES["API_TRUSTED_PROXY_CIDRS"]="$trusted_proxy_value"

if [[ -z "$(trim "${BASE_ENV[KEYCLOAK_HOST]:-}")" ]]; then
  app_host_value="$(trim "${BASE_ENV[APP_HOST]:-}")"
  if [[ -n "$app_host_value" ]]; then
    RUNTIME_OVERRIDES["KEYCLOAK_HOST"]="$app_host_value"
  fi
fi

app_host_value="$(trim "${BASE_ENV[APP_HOST]:-${RUNTIME_OVERRIDES[APP_HOST]:-}}")"
if [[ -n "$app_host_value" ]]; then
  if [[ -z "$(trim "${BASE_ENV[CONNECTOR_API_BASE]:-}")" ]]; then
    RUNTIME_OVERRIDES["CONNECTOR_API_BASE"]="https://${app_host_value}/connector-api"
  fi
  if [[ -z "$(trim "${BASE_ENV[CONNECTOR_BOOTSTRAP_BASE]:-}")" ]]; then
    RUNTIME_OVERRIDES["CONNECTOR_BOOTSTRAP_BASE"]="https://${app_host_value}/connector-bootstrap"
  fi
fi

keycloak_public_host="$(trim "${BASE_ENV[KEYCLOAK_PUBLIC_HOST]:-}")"
if [[ -z "$keycloak_public_host" ]]; then
  if [[ -n "$app_host_value" ]]; then
    keycloak_public_host="$app_host_value"
    RUNTIME_OVERRIDES["KEYCLOAK_PUBLIC_HOST"]="$keycloak_public_host"
  fi
fi

keycloak_admin_public_host="$(trim "${BASE_ENV[KEYCLOAK_ADMIN_PUBLIC_HOST]:-}")"
if [[ -z "$keycloak_admin_public_host" ]]; then
  if [[ -n "$app_host_value" ]]; then
    app_host_suffix="${app_host_value#*.}"
    if [[ "$app_host_suffix" != "$app_host_value" && -n "$app_host_suffix" ]]; then
      keycloak_admin_public_host="idp-admin.${app_host_suffix}"
    fi
  fi
  if [[ -n "$keycloak_admin_public_host" ]]; then
    RUNTIME_OVERRIDES["KEYCLOAK_ADMIN_PUBLIC_HOST"]="$keycloak_admin_public_host"
  fi
fi

if [[ -n "$keycloak_public_host" ]]; then
  keycloak_public_base_url_default="https://${keycloak_public_host}/keycloak"
  if [[ -z "$(trim "${BASE_ENV[NEXT_PUBLIC_KEYCLOAK_BASE_URL]:-}")" ]]; then
    RUNTIME_OVERRIDES["NEXT_PUBLIC_KEYCLOAK_BASE_URL"]="$keycloak_public_base_url_default"
  fi
  if [[ -z "$(trim "${BASE_ENV[KEYCLOAK_PUBLIC_BASE_URL]:-}")" ]]; then
    RUNTIME_OVERRIDES["KEYCLOAK_PUBLIC_BASE_URL"]="$keycloak_public_base_url_default"
  fi
fi

resolved_keycloak_public_base_url="$(trim "${BASE_ENV[KEYCLOAK_PUBLIC_BASE_URL]:-${RUNTIME_OVERRIDES[KEYCLOAK_PUBLIC_BASE_URL]:-}}")"
if [[ -n "$resolved_keycloak_public_base_url" ]]; then
  resolved_keycloak_realm="$(trim "${BASE_ENV[KEYCLOAK_REALM]:-demo}")"
  if [[ -z "$(trim "${BASE_ENV[KEYCLOAK_ISSUER]:-}")" ]]; then
    RUNTIME_OVERRIDES["KEYCLOAK_ISSUER"]="${resolved_keycloak_public_base_url%/}/realms/${resolved_keycloak_realm}"
  fi
  if [[ -z "$(trim "${BASE_ENV[KEYCLOAK_JWKS_URL]:-}")" ]]; then
    RUNTIME_OVERRIDES["KEYCLOAK_JWKS_URL"]="${resolved_keycloak_public_base_url%/}/realms/${resolved_keycloak_realm}/protocol/openid-connect/certs"
  fi
fi

keycloak_admin_enforce_ip_allowlist="$(trim "${BASE_ENV[KEYCLOAK_ADMIN_ENFORCE_IP_ALLOWLIST]:-false}")"
if [[ -z "$keycloak_admin_enforce_ip_allowlist" ]]; then
  keycloak_admin_enforce_ip_allowlist="false"
fi
keycloak_admin_enforce_ip_allowlist="$(printf '%s' "$keycloak_admin_enforce_ip_allowlist" | tr '[:upper:]' '[:lower:]')"
RUNTIME_OVERRIDES["KEYCLOAK_ADMIN_ENFORCE_IP_ALLOWLIST"]="$keycloak_admin_enforce_ip_allowlist"

keycloak_admin_allowed_ips="$(trim "${BASE_ENV[KEYCLOAK_ADMIN_ALLOWED_IPS]:-}")"
if [[ "$keycloak_admin_enforce_ip_allowlist" == "true" ]]; then
  if [[ -z "$keycloak_admin_allowed_ips" ]]; then
    echo "KEYCLOAK_ADMIN_ALLOWED_IPS must be set when KEYCLOAK_ADMIN_ENFORCE_IP_ALLOWLIST=true" >&2
    exit 1
  fi
else
  keycloak_admin_allowed_ips="0.0.0.0/0 ::/0"
fi
RUNTIME_OVERRIDES["KEYCLOAK_ADMIN_ALLOWED_IPS"]="$(normalize_space_separated_list "$keycloak_admin_allowed_ips")"

if [[ -n "${RUNTIME_OVERRIDES[LOKI_BASIC_AUTH_HASH]:-}" ]] && [[ -z "$(trim "${BASE_ENV[LOKI_BASIC_AUTH_USER]:-}")" ]]; then
  RUNTIME_OVERRIDES["LOKI_BASIC_AUTH_USER"]="logsadmin"
fi

if [[ -z "$(trim "${BASE_ENV[CADDY_TLS_ISSUER_DIRECTIVE]:-}")" ]]; then
  RUNTIME_OVERRIDES["CADDY_TLS_ISSUER_DIRECTIVE"]=""
fi

if [[ -n "${RUNTIME_OVERRIDES[MEDIA_MTX_READ_PASS]:-}" ]]; then
  if [[ -z "$(trim "${BASE_ENV[MEDIA_MTX_READ_USER]:-}")" ]]; then
    RUNTIME_OVERRIDES["MEDIA_MTX_READ_USER"]="viewer"
  fi
fi

if [[ -n "${RUNTIME_OVERRIDES[REDIS_PASSWORD]:-}" ]]; then
  redis_password="${RUNTIME_OVERRIDES[REDIS_PASSWORD]}"
  RUNTIME_OVERRIDES["REDIS_URL"]="redis://:${redis_password}@redis:6379/0"
  RUNTIME_OVERRIDES["WATCHLIST_REDIS_URL"]="redis://:${redis_password}@redis:6379/1"
  RUNTIME_OVERRIDES["FORENSICS_REDIS_URL"]="redis://:${redis_password}@redis:6379/3"
  RUNTIME_OVERRIDES["AI_REDIS_URL"]="redis://:${redis_password}@redis:6379/2"
fi

if [[ -z "$(trim "${BASE_ENV[MEDIA_MTX_RTSP_PUBLIC_BASE]:-}")" ]]; then
  rtsp_public_base="$(trim "${BASE_ENV[RTSP_PUBLISH_PUBLIC_BASE]:-${RUNTIME_OVERRIDES[RTSP_PUBLISH_PUBLIC_BASE]:-}}")"
  if [[ -n "$rtsp_public_base" ]]; then
    RUNTIME_OVERRIDES["MEDIA_MTX_RTSP_PUBLIC_BASE"]="$rtsp_public_base"
  fi
fi

escape_env_value() {
  local value="$1"
  value="${value//$'\n'/\\n}"
  printf '%s' "$value"
}

declare -A WRITTEN_KEYS=()
: > "$OUTPUT_ENV_FILE"

for key in "${ordered_keys[@]}"; do
  if [[ -n "${WRITTEN_KEYS[$key]:-}" ]]; then
    continue
  fi
  WRITTEN_KEYS["$key"]=1
  if [[ "$key" == GCP_SECRET_* || "$key" == GCP_PROJECT_ID || "$key" == GCP_SECRET_PREFIX || "$key" == TRUSTED_PROXY_DOCKER_CIDR ]]; then
    continue
  fi
  if [[ -n "${RUNTIME_OVERRIDES[$key]:-}" ]]; then
    printf '%s=%s\n' "$key" "$(escape_env_value "${RUNTIME_OVERRIDES[$key]}")" >> "$OUTPUT_ENV_FILE"
    unset 'RUNTIME_OVERRIDES[$key]'
    continue
  fi
  printf '%s=%s\n' "$key" "${BASE_ENV[$key]}" >> "$OUTPUT_ENV_FILE"
done

for key in "${!RUNTIME_OVERRIDES[@]}"; do
  printf '%s=%s\n' "$key" "$(escape_env_value "${RUNTIME_OVERRIDES[$key]}")" >> "$OUTPUT_ENV_FILE"
done

echo "Rendered runtime env: $OUTPUT_ENV_FILE"
