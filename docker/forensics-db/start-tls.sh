#!/bin/sh
set -eu

mkdir -p /var/lib/postgresql/tls
cp /run/internal-http-pki/forensics-db.crt /var/lib/postgresql/tls/server.crt
cp /run/internal-http-pki/forensics-db.key /var/lib/postgresql/tls/server.key
chown postgres:postgres /var/lib/postgresql/tls/server.crt /var/lib/postgresql/tls/server.key
chmod 600 /var/lib/postgresql/tls/server.key
chmod 644 /var/lib/postgresql/tls/server.crt

exec docker-entrypoint.sh postgres \
  -c ssl=on \
  -c ssl_cert_file=/var/lib/postgresql/tls/server.crt \
  -c ssl_key_file=/var/lib/postgresql/tls/server.key
