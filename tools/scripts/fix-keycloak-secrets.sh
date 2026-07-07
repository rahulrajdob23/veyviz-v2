#!/usr/bin/env bash
set -euo pipefail

cd ~/veyviz-hub

docker compose -f docker-compose.vm.yml --env-file .env.vm up -d keycloak web

docker compose -f docker-compose.vm.yml --env-file .env.vm exec -T keycloak sh -lc '
set -e

PREV_ADMIN_PASSWORD="${KEYCLOAK_ADMIN_PREVIOUS_PASSWORD:-REPLACE_WITH_STRONG_KEYCLOAK_ADMIN_PASSWORD}"

if /opt/keycloak/bin/kcadm.sh config credentials \
  --server http://localhost:8080/keycloak \
  --realm master \
  --user "$KEYCLOAK_ADMIN" \
  --password "$PREV_ADMIN_PASSWORD" >/dev/null 2>&1; then
  :
elif /opt/keycloak/bin/kcadm.sh config credentials \
  --server http://localhost:8080/keycloak \
  --realm master \
  --user "$KEYCLOAK_ADMIN" \
  --password "$KEYCLOAK_ADMIN_PASSWORD" >/dev/null 2>&1; then
  :
else
  echo "unable to authenticate keycloak admin with previous/current password" >&2
  exit 1
fi

/opt/keycloak/bin/kcadm.sh set-password -r master --username "$KEYCLOAK_ADMIN" --new-password "$KEYCLOAK_ADMIN_PASSWORD" >/dev/null
echo "keycloak_admin_password_synced"
'

docker compose -f docker-compose.vm.yml --env-file .env.vm run --rm keycloak-demo-user-bootstrap

docker compose -f docker-compose.vm.yml --env-file .env.vm exec -T keycloak sh -lc '
set -e

/opt/keycloak/bin/kcadm.sh config credentials \
  --server http://localhost:8080/keycloak \
  --realm master \
  --user "$KEYCLOAK_ADMIN" \
  --password "$KEYCLOAK_ADMIN_PASSWORD" >/dev/null

WEB_ID=$(
  /opt/keycloak/bin/kcadm.sh get clients -r "$KEYCLOAK_REALM" -q clientId=hub-web --fields id \
  | sed -n "s/.*\"id\" : \"\\([^\"]*\\)\".*/\\1/p" \
  | head -n1
)

E2E_ID=$(
  /opt/keycloak/bin/kcadm.sh get clients -r "$KEYCLOAK_REALM" -q clientId=hub-e2e --fields id \
  | sed -n "s/.*\"id\" : \"\\([^\"]*\\)\".*/\\1/p" \
  | head -n1
)

if [ -z "$WEB_ID" ] || [ -z "$E2E_ID" ]; then
  echo "unable to resolve hub-web/hub-e2e client IDs" >&2
  exit 1
fi

/opt/keycloak/bin/kcadm.sh update "clients/$WEB_ID" -r "$KEYCLOAK_REALM" -s "secret=$KEYCLOAK_CLIENT_SECRET_WEB" >/dev/null
/opt/keycloak/bin/kcadm.sh update "clients/$E2E_ID" -r "$KEYCLOAK_REALM" -s "secret=$KEYCLOAK_CLIENT_SECRET_E2E" >/dev/null

echo "keycloak_client_secrets_updated"
'

docker compose -f docker-compose.vm.yml --env-file .env.vm restart web api-gateway-core
