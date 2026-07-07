#!/bin/sh
set -eu

: "${TLS_PROXY_PORT:?TLS_PROXY_PORT is required}"
: "${TLS_PROXY_TARGET_PORT:?TLS_PROXY_TARGET_PORT is required}"
: "${TLS_PROXY_CERT:?TLS_PROXY_CERT is required}"
: "${TLS_PROXY_KEY:?TLS_PROXY_KEY is required}"

TLS_PROXY_TARGET_HOST="${TLS_PROXY_TARGET_HOST:-127.0.0.1}"

exec socat \
  OPENSSL-LISTEN:"${TLS_PROXY_PORT}",reuseaddr,fork,cert="${TLS_PROXY_CERT}",key="${TLS_PROXY_KEY}",verify=0 \
  TCP:"${TLS_PROXY_TARGET_HOST}:${TLS_PROXY_TARGET_PORT}"
