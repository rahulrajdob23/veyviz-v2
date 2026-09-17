#!/bin/sh
# In-pod TURN allocation probe. Reproduces the EXACT credential form the signaling
# service mints for browsers/phones (services/signaling/src/index.ts:1108-1113):
#   username   = "<unix_now + 300>:signaling"
#   credential = base64( HMAC-SHA1( TURN_STATIC_AUTH_SECRET, username ) )
# Neither the static secret nor the derived credential is ever printed: all output is
# passed through a redactor before it leaves the pod.
set -u
SECRET_FILE=/run/secrets/veyviz/live-video/TURN_STATIC_AUTH_SECRET
S=$(cat "$SECRET_FILE")
U="$(( $(date +%s) + 300 )):signaling"
P=$(printf '%s' "$U" | openssl dgst -sha1 -hmac "$S" -binary | base64)

echo "credential-form: username=<epoch+300>:signaling  (this run: ${U})"
echo "credential-len : ${#P} base64 chars  (value never printed)"
echo "secret-present : $( [ -n "$S" ] && echo yes || echo NO ) len=${#S}"
echo

redact() { sed -e "s|$P|<REDACTED-TURN-CREDENTIAL>|g" -e "s|$S|<REDACTED-STATIC-SECRET>|g"; }

run() {
  label="$1"; shift
  echo "===== ${label} ====="
  echo "\$ turnutils_uclient $* -u <user> -w <redacted> ${TARGET}"
  # -I skip CreatePermission (coturn denies RFC1918 peers here), -c no rtcp,
  # -n 1 one message, -v verbose so the ALLOCATE result is printed.
  timeout 25 turnutils_uclient "$@" -v -I -c -n 1 -e 8.8.8.8 -u "$U" -w "$P" "$TARGET" 2>&1 | redact
  echo "[exit=$?]"
  echo
}

TARGET="${1:?target ip required}"
echo "########## TARGET=${TARGET} ##########"
run "UDP  3478  (turn-udp door)"        -p 3478
run "TCP  3478  (turn-tcp door)"   -t   -p 3478
run "TLS  5349  (turn-tcp door, TURNS)" -t -S -p 5349
