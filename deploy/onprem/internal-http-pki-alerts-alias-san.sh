#!/bin/sh
# On-premise only. Runs immediately after docker/internal-http-pki/init.sh, in the same
# container, on the same /pki volume.
#
# WHY THIS EXISTS
# ---------------
# The on-prem stack runs ONE api-gateway. It carries the network alias `api-gateway-alerts`
# as well as `api-gateway-core`, because the shared docker/caddy/Caddyfile sends two
# machine-ingress routes to that second name:
#
#   /ingest-api/api/media/alerts*      -> https://api-gateway-alerts:3443
#   /ingest-api/api/media/recordings*  -> https://api-gateway-alerts:3443
#
# Both use `tls_server_name api-gateway-alerts` and pin the internal CA, so the alias alone
# is not enough: the certificate the gateway's TLS sidecar presents must actually name
# `api-gateway-alerts`, or the handshake fails and both routes return 502 - meaning the
# connector cannot upload alert evidence or recording media.
#
# init.sh issues api-gateway-core.crt with SANs
#   DNS:api-gateway-core,DNS:localhost,IP:127.0.0.1
# and it is shared with the cloud deployment, so it is not edited here. This re-issues that
# one certificate from the same key and the same CA, adding DNS:api-gateway-alerts.
#
# Idempotent: does nothing if the certificate already names the alias, so restarts and
# upgrades of an already-installed box are safe.
set -eu

PKI_DIR=/pki
CRT="$PKI_DIR/api-gateway-core.crt"
KEY="$PKI_DIR/api-gateway-core.key"
ALIAS=api-gateway-alerts

if ! openssl x509 -in "$CRT" -noout -checkhost "$ALIAS" >/dev/null 2>&1; then
  openssl req -new -key "$KEY" -subj "/CN=api-gateway-core/O=Veyviz" \
    -out "$PKI_DIR/api-gateway-core.csr"
  cat > /tmp/api-gateway-core-onprem.ext <<EOF
[v3_server]
subjectAltName=DNS:api-gateway-core,DNS:$ALIAS,DNS:localhost,IP:127.0.0.1
extendedKeyUsage=serverAuth
keyUsage=digitalSignature,keyEncipherment
basicConstraints=CA:FALSE
subjectKeyIdentifier=hash
authorityKeyIdentifier=keyid,issuer
EOF
  openssl x509 -req -in "$PKI_DIR/api-gateway-core.csr" -CA "$PKI_DIR/internal-http-ca.crt" \
    -CAkey "$PKI_DIR/internal-http-ca.key" -CAcreateserial -out "$CRT" \
    -days 825 -sha256 -extfile /tmp/api-gateway-core-onprem.ext -extensions v3_server
  rm -f "$PKI_DIR/api-gateway-core.csr" /tmp/api-gateway-core-onprem.ext
  chmod 644 "$CRT"
fi

# The check. If the certificate on disk does not name both hosts, fail here rather than let
# the gateway come up serving a certificate Caddy will reject at handshake time. This runs
# under `set -e`, so a failure aborts the init container and dependents never start.
openssl x509 -in "$CRT" -noout -checkhost api-gateway-core >/dev/null
openssl x509 -in "$CRT" -noout -checkhost "$ALIAS" >/dev/null
