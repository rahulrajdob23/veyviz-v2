#!/bin/sh
set -eu

apk add --no-cache openssl openjdk21-jre-headless >/dev/null

PKI_DIR=/pki
WEBRTC_PKI_DIR=/run/webrtc-pki
TRUSTSTORE_PASSWORD="${INTERNAL_HTTP_TRUSTSTORE_PASSWORD:-changeit}"

mkdir -p "$PKI_DIR"

if [ ! -s "$PKI_DIR/internal-http-ca.key" ] || [ ! -s "$PKI_DIR/internal-http-ca.crt" ]; then
  openssl genrsa -out "$PKI_DIR/internal-http-ca.key" 4096
  cat > /tmp/internal-http-ca.cnf <<'EOF'
[req]
distinguished_name = dn
x509_extensions = v3_ca
prompt = no
[dn]
CN = Veyviz Internal HTTP CA
O = Veyviz
[v3_ca]
basicConstraints = critical,CA:TRUE,pathlen:0
keyUsage = critical,keyCertSign,cRLSign
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid:always,issuer
EOF
  openssl req -x509 -new -nodes -key "$PKI_DIR/internal-http-ca.key" -sha256 -days 3650 \
    -config /tmp/internal-http-ca.cnf -out "$PKI_DIR/internal-http-ca.crt"
  rm -f /tmp/internal-http-ca.cnf
fi

issue_server_cert() {
  name="$1"
  common_name="$2"
  san_list="$3"
  key_path="$PKI_DIR/$name.key"
  cert_path="$PKI_DIR/$name.crt"
  if [ -s "$key_path" ] && [ -s "$cert_path" ]; then
    if [ "$name" = "redis" ] && [ -n "${REDIS_TAILNET_TLS_DNS:-}" ]; then
      if openssl x509 -in "$cert_path" -noout -checkhost "$REDIS_TAILNET_TLS_DNS" >/dev/null 2>&1; then
        return 0
      fi
      rm -f "$key_path" "$cert_path"
    else
      return 0
    fi
  fi

  openssl genrsa -out "$key_path" 2048
  openssl req -new -key "$key_path" -subj "/CN=$common_name/O=Veyviz" \
    -out "$PKI_DIR/$name.csr"
  cat > "/tmp/$name.ext" <<EOF
[v3_server]
subjectAltName=$san_list
extendedKeyUsage=serverAuth
keyUsage=digitalSignature,keyEncipherment
basicConstraints=CA:FALSE
subjectKeyIdentifier=hash
authorityKeyIdentifier=keyid,issuer
EOF
  openssl x509 -req -in "$PKI_DIR/$name.csr" -CA "$PKI_DIR/internal-http-ca.crt" \
    -CAkey "$PKI_DIR/internal-http-ca.key" -CAcreateserial -out "$cert_path" \
    -days 825 -sha256 -extfile "/tmp/$name.ext" -extensions v3_server
  rm -f "$PKI_DIR/$name.csr" "/tmp/$name.ext"
}

issue_server_cert "web" "web" "DNS:web,DNS:localhost,IP:127.0.0.1"
issue_server_cert "api-gateway-core" "api-gateway-core" "DNS:api-gateway-core,DNS:localhost,IP:127.0.0.1"
issue_server_cert "api-gateway-alerts" "api-gateway-alerts" "DNS:api-gateway-alerts,DNS:localhost,IP:127.0.0.1"
issue_server_cert "alerts-service" "alerts-service" "DNS:alerts-service,DNS:localhost,IP:127.0.0.1"
issue_server_cert "topology-service" "topology-service" "DNS:topology-service,DNS:localhost,IP:127.0.0.1"
issue_server_cert "recordings-service" "recordings-service" "DNS:recordings-service,DNS:localhost,IP:127.0.0.1"
issue_server_cert "mobile-experience-service" "mobile-experience-service" "DNS:mobile-experience-service,DNS:localhost,IP:127.0.0.1"
issue_server_cert "watchlist-service" "watchlist-service" "DNS:watchlist-service,DNS:localhost,IP:127.0.0.1"
issue_server_cert "reports-service" "reports-service" "DNS:reports-service,DNS:localhost,IP:127.0.0.1"
issue_server_cert "analytics-service" "analytics-service" "DNS:analytics-service,DNS:localhost,IP:127.0.0.1"
issue_server_cert "signaling" "signaling" "DNS:signaling,DNS:localhost,IP:127.0.0.1"
issue_server_cert "mqtt-bridge" "mqtt-bridge" "DNS:mqtt-bridge,DNS:localhost,IP:127.0.0.1"
issue_server_cert "keycloak" "keycloak" "DNS:keycloak,DNS:localhost,IP:127.0.0.1"
issue_server_cert "keycloak-db" "keycloak-db" "DNS:keycloak-db,DNS:localhost,IP:127.0.0.1"
issue_server_cert "forensics-db" "forensics-db" "DNS:forensics-db,DNS:localhost,IP:127.0.0.1"
issue_server_cert "mongo" "mongo" "DNS:mongo,DNS:localhost,IP:127.0.0.1"
redis_san_list="DNS:redis,DNS:localhost,IP:127.0.0.1"
if [ -n "${REDIS_TAILNET_TLS_DNS:-}" ]; then
  redis_san_list="${redis_san_list},DNS:${REDIS_TAILNET_TLS_DNS}"
fi
issue_server_cert "redis" "redis" "$redis_san_list"
issue_server_cert "redis-auth" "redis-auth" "DNS:redis-auth,DNS:localhost,IP:127.0.0.1"
issue_server_cert "loki" "loki" "DNS:loki,DNS:localhost,IP:127.0.0.1"
issue_server_cert "mediamtx" "mediamtx" "DNS:mediamtx,DNS:localhost,IP:127.0.0.1"

cat "$PKI_DIR/mongo.crt" "$PKI_DIR/mongo.key" > "$PKI_DIR/mongo.pem"

cp "$PKI_DIR/internal-http-ca.crt" "$PKI_DIR/node-extra-ca-bundle.crt"
if [ -s "$WEBRTC_PKI_DIR/webrtc-dtls-ca.crt" ]; then
  printf '\n' >> "$PKI_DIR/node-extra-ca-bundle.crt"
  cat "$WEBRTC_PKI_DIR/webrtc-dtls-ca.crt" >> "$PKI_DIR/node-extra-ca-bundle.crt"
fi

rm -f "$PKI_DIR/internal-http-truststore.jks"
keytool -importcert -noprompt \
  -alias internal-http-ca \
  -file "$PKI_DIR/internal-http-ca.crt" \
  -keystore "$PKI_DIR/internal-http-truststore.jks" \
  -storepass "$TRUSTSTORE_PASSWORD"

chown 1000:0 "$PKI_DIR/keycloak.key" "$PKI_DIR/keycloak.crt" "$PKI_DIR/internal-http-truststore.jks"
chown 10001:10001 "$PKI_DIR/loki.key" "$PKI_DIR/loki.crt"
chmod 640 \
  "$PKI_DIR/internal-http-ca.key" \
  "$PKI_DIR/web.key" \
  "$PKI_DIR/api-gateway-core.key" \
  "$PKI_DIR/api-gateway-alerts.key" \
  "$PKI_DIR/alerts-service.key" \
  "$PKI_DIR/topology-service.key" \
  "$PKI_DIR/recordings-service.key" \
  "$PKI_DIR/mobile-experience-service.key" \
  "$PKI_DIR/watchlist-service.key" \
  "$PKI_DIR/reports-service.key" \
  "$PKI_DIR/analytics-service.key" \
  "$PKI_DIR/signaling.key" \
  "$PKI_DIR/mqtt-bridge.key" \
  "$PKI_DIR/keycloak.key" \
  "$PKI_DIR/keycloak-db.key" \
  "$PKI_DIR/forensics-db.key" \
  "$PKI_DIR/mongo.key" \
  "$PKI_DIR/loki.key" \
  "$PKI_DIR/redis.key" \
  "$PKI_DIR/redis-auth.key" \
  "$PKI_DIR/mediamtx.key"
chmod 644 \
  "$PKI_DIR/internal-http-ca.crt" \
  "$PKI_DIR/node-extra-ca-bundle.crt" \
  "$PKI_DIR/web.crt" \
  "$PKI_DIR/api-gateway-core.crt" \
  "$PKI_DIR/api-gateway-alerts.crt" \
  "$PKI_DIR/alerts-service.crt" \
  "$PKI_DIR/topology-service.crt" \
  "$PKI_DIR/recordings-service.crt" \
  "$PKI_DIR/mobile-experience-service.crt" \
  "$PKI_DIR/watchlist-service.crt" \
  "$PKI_DIR/reports-service.crt" \
  "$PKI_DIR/analytics-service.crt" \
  "$PKI_DIR/signaling.crt" \
  "$PKI_DIR/mqtt-bridge.crt" \
  "$PKI_DIR/keycloak.crt" \
  "$PKI_DIR/keycloak-db.crt" \
  "$PKI_DIR/forensics-db.crt" \
  "$PKI_DIR/mongo.crt" \
  "$PKI_DIR/mongo.pem" \
  "$PKI_DIR/loki.crt" \
  "$PKI_DIR/redis.crt" \
  "$PKI_DIR/redis-auth.crt" \
  "$PKI_DIR/mediamtx.crt"
chmod 640 "$PKI_DIR/internal-http-truststore.jks"
