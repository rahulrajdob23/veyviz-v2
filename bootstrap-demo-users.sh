#!/bin/sh
set -eu

if [ "${KEYCLOAK_BOOTSTRAP_DEMO_USERS:-false}" != "true" ]; then
  echo "[keycloak-demo-user-bootstrap] disabled"
  exit 0
fi

server_url="${KEYCLOAK_SERVER_URL:-http://keycloak:8080/keycloak}"
realm="${KEYCLOAK_REALM:-demo}"
admin_user="${KEYCLOAK_ADMIN:-}"
admin_password="${KEYCLOAK_ADMIN_PASSWORD:-}"
admin_demo_user="${KEYCLOAK_DEMO_ADMIN_USERNAME:-admin}"
admin_demo_password="${KEYCLOAK_DEMO_ADMIN_PASSWORD:-}"
viewer_demo_user="${KEYCLOAK_DEMO_VIEWER_USERNAME:-security-officer}"
viewer_demo_password="${KEYCLOAK_DEMO_VIEWER_PASSWORD:-}"
web_client_id="${KEYCLOAK_CLIENT_ID_WEB:-hub-web}"
app_host="${APP_HOST:-}"
demo_password_policy="${KEYCLOAK_DEMO_PASSWORD_POLICY:-}"

if [ -z "$admin_user" ] || [ -z "$admin_password" ]; then
  echo "[keycloak-demo-user-bootstrap] missing KEYCLOAK_ADMIN or KEYCLOAK_ADMIN_PASSWORD" >&2
  exit 1
fi

login_attempt=1
while :; do
  if /opt/keycloak/bin/kcadm.sh config credentials \
    --server "$server_url" \
    --realm master \
    --user "$admin_user" \
    --password "$admin_password" >/dev/null 2>&1; then
    break
  fi

  if [ "$login_attempt" -ge 30 ]; then
    echo "[keycloak-demo-user-bootstrap] failed to authenticate to Keycloak after 30 attempts" >&2
    exit 1
  fi

  login_attempt=$((login_attempt + 1))
  sleep 2
done

set_demo_password() {
  username="$1"
  password="$2"

  if [ -z "$password" ]; then
    echo "[keycloak-demo-user-bootstrap] skipping $username because no password was provided"
    return 0
  fi

  /opt/keycloak/bin/kcadm.sh set-password \
    -r "$realm" \
    --username "$username" \
    --new-password "$password"

  echo "[keycloak-demo-user-bootstrap] updated password for $username"
}

set_demo_password_policy() {
  policy="$1"

  if [ -z "$policy" ]; then
    return 0
  fi

  /opt/keycloak/bin/kcadm.sh update "realms/$realm" \
    -s "passwordPolicy=$policy"

  echo "[keycloak-demo-user-bootstrap] updated password policy for realm $realm"
}

configure_web_client_urls() {
  if [ -z "$app_host" ]; then
    echo "[keycloak-demo-user-bootstrap] skipping client URL sync because APP_HOST is empty"
    return 0
  fi

  client_json="$(/opt/keycloak/bin/kcadm.sh get clients -r "$realm" -q clientId="$web_client_id")"
  client_uuid="$(printf '%s\n' "$client_json" | sed -n 's/.*"id" : "\(.*\)".*/\1/p' | head -n1)"

  if [ -z "$client_uuid" ]; then
    echo "[keycloak-demo-user-bootstrap] could not find client $web_client_id in realm $realm" >&2
    exit 1
  fi

  app_base="https://$app_host"
  callback_uri="${app_base}/api/auth/callback/keycloak"
  logout_uri="${app_base}/login"

  /opt/keycloak/bin/kcadm.sh update "clients/$client_uuid" -r "$realm" \
    -s "rootUrl=$app_base" \
    -s "baseUrl=$app_base" \
    -s "redirectUris=[\"$callback_uri\"]" \
    -s "webOrigins=[\"$app_base\"]" \
    -s "attributes.\"post.logout.redirect.uris\"=\"$logout_uri\""

  echo "[keycloak-demo-user-bootstrap] synced client URLs for $web_client_id to $app_base"
}

configure_web_client_urls
set_demo_password_policy "$demo_password_policy"
set_demo_password "$admin_demo_user" "$admin_demo_password"
set_demo_password "$viewer_demo_user" "$viewer_demo_password"
