#!/bin/sh
set -eu

ACL_FILE="/data/users.acl"
WRITER_USER="${REDIS_OCCUPANCY_WRITER_USERNAME:-}"
WRITER_PASS="${REDIS_OCCUPANCY_WRITER_PASSWORD:-}"
WRITER_STREAM_KEYS="${REDIS_STREAM_WRITER_KEYS:-}"
EXTERNAL_WRITERS_ACL_FILE="${REDIS_EXTERNAL_WRITERS_ACL_FILE:-/run/redis-acl-writers/users.acl}"
REDIS_MAXMEMORY="${REDIS_MAXMEMORY:-512mb}"
REDIS_MAXMEMORY_POLICY="${REDIS_MAXMEMORY_POLICY:-volatile-lru}"
TLS_CERT_FILE="${REDIS_TLS_CERT_FILE:-/run/internal-http-pki/redis.crt}"
TLS_KEY_FILE="${REDIS_TLS_KEY_FILE:-/run/internal-http-pki/redis.key}"
TLS_CA_CERT_FILE="${REDIS_TLS_CA_CERT_FILE:-/run/internal-http-pki/internal-http-ca.crt}"

if [ -z "$WRITER_STREAM_KEYS" ]; then
  WRITER_STREAM_KEYS="${REDIS_STREAM_KEY:-img:stream},${PERIMETER_STREAM_KEY:-analytics:perimeter},${FOOTFALL_STREAM_KEY:-analytics:footfall},${LNPR_STREAM_KEY:-analytics:lnpr},${ANALYTICS_STREAM_KEY:-analytics:stream}"
fi

cat > "$ACL_FILE" <<EOF
user default on >${REDIS_PASSWORD} ~* &* +@all
EOF

if [ -n "$WRITER_USER" ] && [ -n "$WRITER_PASS" ]; then
  writer_patterns=''
  OLD_IFS="$IFS"
  IFS=','
  for raw_key in $WRITER_STREAM_KEYS; do
    key="$(printf '%s' "$raw_key" | sed 's/^ *//; s/ *$//')"
    if [ -n "$key" ]; then
      writer_patterns="${writer_patterns} ~${key}"
    fi
  done
  IFS="$OLD_IFS"
  if [ -z "$writer_patterns" ]; then
    writer_patterns=' ~img:stream'
  fi
  printf 'user %s on >%s%s +xadd +ping +select +hello\n' \
    "$WRITER_USER" \
    "$WRITER_PASS" \
    "$writer_patterns" >> "$ACL_FILE"
fi

if [ -r "$EXTERNAL_WRITERS_ACL_FILE" ]; then
  printf '\n' >> "$ACL_FILE"
  cat "$EXTERNAL_WRITERS_ACL_FILE" >> "$ACL_FILE"
fi

exec redis-server \
  --appendonly yes \
  --aclfile "$ACL_FILE" \
  --maxmemory "$REDIS_MAXMEMORY" \
  --maxmemory-policy "$REDIS_MAXMEMORY_POLICY" \
  --port 0 \
  --tls-port 6379 \
  --tls-cert-file "$TLS_CERT_FILE" \
  --tls-key-file "$TLS_KEY_FILE" \
  --tls-ca-cert-file "$TLS_CA_CERT_FILE" \
  --tls-auth-clients no
