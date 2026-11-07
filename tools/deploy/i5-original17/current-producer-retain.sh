#!/usr/bin/env bash
set -euo pipefail
[[ "${BUILD_ID:-}" =~ ^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$ ]]
[[ "${I5_RUN_ID:-}" =~ ^i5-prerequisite-[a-f0-9]{32}$ ]]
base="gs://veyviz-staging-release-evidence/release-evidence/i5-current-prerequisite/${I5_RUN_ID}"
for name in initial diagnostics; do
  file="/workspace/artifacts/i5-current-effect-${name}.sealed.json"
  test -f "$file" && test ! -L "$file" && test -s "$file"
  gcloud storage cp --if-generation-match=0 "$file" "$base/diagnostics-${name}.sealed.json" --project=veyviz-staging --quiet
done
