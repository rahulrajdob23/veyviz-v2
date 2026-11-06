#!/usr/bin/env bash
# Fixed Cloud Build prerequisite producer. One provider step owns fetch, effect,
# sealing and cleanup; ordinary failures never become successful receipts.
set -uo pipefail
umask 077
role=${1-}; uri=${2-}; generation=${3-}; expected=${4-}
[[ "$role" = iam || "$role" = indexes || "$role" = recovery ]] || exit 1
[[ "$uri" =~ ^gs://veyviz-staging-release-evidence/release-evidence/[A-Za-z0-9._/-]+$ && "$uri" != *..* ]] || exit 1
[[ "$generation" =~ ^[1-9][0-9]*$ && "$expected" =~ ^[a-f0-9]{64}$ && "${BUILD_ID-}" =~ ^[a-f0-9-]{36}$ ]] || exit 1
input=/run/veyviz-private/capture-central-input
case "$role" in indexes) short=index;; iam) short=iam;; recovery) short=recovery;; esac
actual=/run/veyviz-private/capture-central-$short
out=/workspace/artifacts/central-prerequisite-runner
[[ ! -e "$input" && ! -e "$actual" && ! -e "$out" ]] || exit 1
mkdir -p "$input" "$out" || exit 1
printf '%s' "$BUILD_ID" > "$input/owner"
export CENTRAL_INPUT_URI="$uri" CENTRAL_INPUT_GENERATION="$generation" CENTRAL_INPUT_SHA256="$expected"
rc=1; sealrc=1; cleanrc=1
(
 set -euo pipefail
 gcloud storage cp "$uri#$generation" "$input/archive.json" --project=veyviz-staging --quiet
 printf '%s  %s\n' "$expected" "$input/archive.json" | sha256sum --check --strict >/dev/null
 bash tools/deploy/cloud-runtime/install-toolchain.sh
 export PATH="/tools/bin:/tools:$PATH"
 /tools/bin/node tools/deploy/central-prerequisite-input.cjs "$role"
 /tools/bin/node "tools/deploy/central-prerequisite-live-$short.cjs"
) >"$input/operation.log" 2>&1
rc=$?
(
 set -euo pipefail
 test -x /tools/bin/node
 key=160c087ff97f227d6ab5a67fb11b7a092531d52a0c513f8870b6a2bec21b7c6c
 gcloud storage cp "gs://veyviz-staging-release-evidence/release-evidence/stg133-20261010-r01/cloud-inputs/b4c1bc8a-b065-4d10-9a69-59683d59777f/assets/$key.bin" "$out/public.pem" --project=veyviz-staging --quiet
 printf '%s  %s\n' "$key" "$out/public.pem" | sha256sum --check --strict >/dev/null
 /tools/bin/node -e 'const f=require("fs");f.writeFileSync(process.argv[1],JSON.stringify({roots:[process.argv[2],process.argv[3]],publicKey:{path:process.argv[4],sha256:process.argv[5]},buildId:process.env.BUILD_ID,attempt:"stg133-20261010-"+process.env.BUILD_ID}),{flag:"wx"})' "$out/seal-request.json" "$input" "$actual" "$out/public.pem" "$key"
 /tools/bin/node tools/deploy/cloud-runtime/seal-runtime-originals.mjs "$out/seal-request.json" "$out/originals.sealed.json" >/dev/null
 gcloud storage cp --if-generation-match=0 "$out/originals.sealed.json" "gs://veyviz-staging-release-evidence/release-evidence/central-prerequisite-originals/$role/$BUILD_ID/originals.sealed.json" --project=veyviz-staging --quiet
) >"$out/seal.log" 2>&1
sealrc=$?
(
 set -euo pipefail
 test "$sealrc" = 0
test "$(cat "$input/owner")" = "$BUILD_ID"
 test ! -L "$input" && rm -r -- "$input" && test ! -e "$input"
 if test -e "$actual"; then test ! -L "$actual" && test "$(cat "$actual/owner")" = "$BUILD_ID" && rm -r -- "$actual" && test ! -e "$actual"; fi
) >"$out/cleanup.log" 2>&1
cleanrc=$?
printf '{"role":"%s","operation":%d,"seal":%d,"cleanup":%d}\n' "$role" "$rc" "$sealrc" "$cleanrc" > "$out/status.json"
test "$rc" = 0 && test "$sealrc" = 0 && test "$cleanrc" = 0
