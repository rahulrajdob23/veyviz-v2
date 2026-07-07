#!/bin/sh
set -eu

if [ "${KEYCLOAK_BOOTSTRAP_DEMO_USERS:-false}" != "true" ]; then
  echo "[keycloak-demo-user-bootstrap] disabled"
  exit 0
fi

server_url="${KEYCLOAK_SERVER_URL:-https://keycloak:8443/keycloak}"
realm="${KEYCLOAK_REALM:-demo}"
admin_user="${KEYCLOAK_ADMIN:-}"
admin_password="${KEYCLOAK_ADMIN_PASSWORD:-}"
admin_demo_user="${KEYCLOAK_DEMO_ADMIN_USERNAME:-admin}"
admin_demo_password="${KEYCLOAK_DEMO_ADMIN_PASSWORD:-}"
viewer_demo_user="${KEYCLOAK_DEMO_VIEWER_USERNAME:-security-officer}"
viewer_demo_password="${KEYCLOAK_DEMO_VIEWER_PASSWORD:-}"
lnpr_denied_demo_user="${KEYCLOAK_DEMO_LNPR_DENIED_USERNAME:-}"
lnpr_denied_demo_password="${KEYCLOAK_DEMO_LNPR_DENIED_PASSWORD:-}"
web_client_id="${KEYCLOAK_CLIENT_ID_WEB:-hub-web}"
app_host="${APP_HOST:-}"
demo_password_policy="${KEYCLOAK_DEMO_PASSWORD_POLICY:-}"
truststore_path="${KEYCLOAK_TRUSTSTORE_PATH:-}"
truststore_password="${KEYCLOAK_TRUSTSTORE_PASSWORD:-}"

if [ -z "$admin_user" ] || [ -z "$admin_password" ]; then
  echo "[keycloak-demo-user-bootstrap] missing KEYCLOAK_ADMIN or KEYCLOAK_ADMIN_PASSWORD" >&2
  exit 1
fi

login_attempt=1
if [ -n "$truststore_path" ]; then
  if [ -n "$truststore_password" ]; then
    /opt/keycloak/bin/kcadm.sh config truststore \
      --trustpass "$truststore_password" \
      "$truststore_path" >/dev/null
  else
    /opt/keycloak/bin/kcadm.sh config truststore "$truststore_path" >/dev/null
  fi
fi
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

  user_id="$(find_user_id "$username")"
  if [ -z "$user_id" ]; then
    email="$username"
    case "$email" in
      *@*) ;;
      *) email="${username}@demo.local" ;;
    esac
    user_id="$(find_user_id "$email")"
  fi

  if [ -n "$user_id" ]; then
    /opt/keycloak/bin/kcadm.sh set-password \
      -r "$realm" \
      --userid "$user_id" \
      --new-password "$password"
  else
  /opt/keycloak/bin/kcadm.sh set-password \
    -r "$realm" \
    --username "$username" \
    --new-password "$password"
  fi

  echo "[keycloak-demo-user-bootstrap] updated password for $username"
}

assign_realm_role() {
  username="$1"
  role_name="$2"

  if [ -z "$username" ] || [ -z "$role_name" ]; then
    return 0
  fi

  user_id="$(find_user_id "$username")"
  if [ -z "$user_id" ]; then
    email="$username"
    case "$email" in
      *@*) ;;
      *) email="${username}@demo.local" ;;
    esac
    user_id="$(find_user_id "$email")"
  fi

  if [ -z "$user_id" ]; then
    echo "[keycloak-demo-user-bootstrap] could not resolve user id for $username role $role_name" >&2
    return 1
  fi

  /opt/keycloak/bin/kcadm.sh add-roles \
    -r "$realm" \
    --uid "$user_id" \
    --rolename "$role_name"

  echo "[keycloak-demo-user-bootstrap] assigned realm role $role_name to $username"
}

find_user_id() {
  identifier="$1"
  user_id="$(
    /opt/keycloak/bin/kcadm.sh get users -r "$realm" -q username="$identifier" -q exact=true \
      | sed -n 's/.*"id"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' \
      | head -n1
  )"
  if [ -n "$user_id" ]; then
    printf '%s\n' "$user_id"
    return 0
  fi

  /opt/keycloak/bin/kcadm.sh get users -r "$realm" -q email="$identifier" -q exact=true \
    | sed -n 's/.*"id"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' \
    | head -n1
}

ensure_demo_user() {
  username="$1"
  first_name="${2:-Demo}"
  last_name="${3:-User}"

  if [ -z "$username" ]; then
    return 0
  fi

  email="$username"
  case "$email" in
    *@*) ;;
    *) email="${username}@demo.local" ;;
  esac

  user_id="$(find_user_id "$username")"
  if [ -n "$user_id" ]; then
    echo "[keycloak-demo-user-bootstrap] user $username already exists"
    return 0
  fi

  create_output="$(
    /opt/keycloak/bin/kcadm.sh create users -r "$realm" \
      -s "username=$username" \
      -s "email=$email" \
      -s "enabled=true" \
      -s "emailVerified=true" \
      -s "firstName=$first_name" \
      -s "lastName=$last_name" 2>&1
  )" || {
    case "$create_output" in
      *"User exists with same email"*|*"User exists with same username"*)
        echo "[keycloak-demo-user-bootstrap] user $username already exists"
        return 0
        ;;
      *)
        printf '%s\n' "$create_output" >&2
        return 1
        ;;
    esac
  }

  echo "[keycloak-demo-user-bootstrap] created user $username"
}

sync_demo_user_profile() {
  username="$1"
  first_name="${2:-Demo}"
  last_name="${3:-User}"

  if [ -z "$username" ]; then
    return 0
  fi

  email="$username"
  case "$email" in
    *@*) ;;
    *) email="${username}@demo.local" ;;
  esac

  user_id="$(find_user_id "$username")"
  if [ -z "$user_id" ]; then
    user_id="$(find_user_id "$email")"
  fi
  if [ -z "$user_id" ]; then
    echo "[keycloak-demo-user-bootstrap] could not resolve user id for $username" >&2
    return 1
  fi

  /opt/keycloak/bin/kcadm.sh update "users/$user_id" -r "$realm" \
    -s "username=$username" \
    -s "email=$email" \
    -s "enabled=true" \
    -s "emailVerified=true" \
    -s "firstName=$first_name" \
    -s "lastName=$last_name" \
    -s 'requiredActions=[]'

  echo "[keycloak-demo-user-bootstrap] synced profile for $username"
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
ensure_demo_user "$admin_demo_user" "ASVS" "Admin"
sync_demo_user_profile "$admin_demo_user" "ASVS" "Admin"
ensure_demo_user "$viewer_demo_user" "Security" "Officer"
sync_demo_user_profile "$viewer_demo_user" "Security" "Officer"
ensure_demo_user "$lnpr_denied_demo_user" "LNPR" "Denied"
sync_demo_user_profile "$lnpr_denied_demo_user" "LNPR" "Denied"
set_demo_password "$admin_demo_user" "$admin_demo_password"
set_demo_password "$viewer_demo_user" "$viewer_demo_password"
set_demo_password "$lnpr_denied_demo_user" "$lnpr_denied_demo_password"
assign_realm_role "$admin_demo_user" "admin"
assign_realm_role "$viewer_demo_user" "viewer"
assign_realm_role "$lnpr_denied_demo_user" "viewer"
