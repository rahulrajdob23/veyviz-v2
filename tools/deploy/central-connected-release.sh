#!/usr/bin/env bash
# One admitted central runtime invocation. The runtime owns all effects and sealing.
set -uo pipefail
umask 077
[[ ${BUILD_ID-} =~ ^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$ && ${PROJECT_ID-} = veyviz-staging && $# = 0 ]] || exit 1
for name in operator-label-image-update.REQUIRED.json central-connected-policy.original.json central-prerequisites.original.json central-source-permit.original.json central-recovery-plan.original.json retention-public.pem; do
 [[ -f "/workspace/$name" && ! -L "/workspace/$name" ]] || exit 1
done
private=/run/veyviz-private/capture-central-connected-runtime
mkdir -p /run/veyviz-private
[[ -d /run/veyviz-private && ! -L /run/veyviz-private && ! -e "$private" ]] || exit 1
mkdir "$private" || exit 1
printf %s "$BUILD_ID" >"$private/owner"
bash tools/deploy/cloud-runtime/install-toolchain.sh || exit 1
export PATH="/tools/bin:/tools:$PATH" CENTRAL_CONNECTED_RELEASE_ONLY=1
/tools/bin/node tools/deploy/reports-image-update.cjs
rc=$?
# Only the runtime's confirmed successful, sealed-and-retained outcome permits cleanup.
# On a failed or ambiguous outcome leave the owned private originals for reconciliation.
if [[ "$rc" = 0 ]]; then
 [[ -f /workspace/central-originals.sealed.json && ! -L /workspace/central-originals.sealed.json && -f "$private/owner" && ! -L "$private/owner" && "$(cat "$private/owner")" = "$BUILD_ID" && ! -L "$private" ]] || exit 1
 rm -r -- "$private" || exit 1
 [[ ! -e "$private" ]] || exit 1
fi
exit "$rc"
