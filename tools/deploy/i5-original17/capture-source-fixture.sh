#!/usr/bin/env bash
# Cloud-only projection. Input remains in the private runtime filesystem.
set -euo pipefail
if [[ $# -ne 2 ]]; then echo 'usage: capture-source-fixture.sh PRIVATE_INPUT_DIR RESULTS_OUTPUT_DIR' >&2; exit 2; fi
input="$1"; output="$2"
case "$input" in /run/veyviz-private/*) ;; *) echo 'PRIVATE_INPUT_REQUIRED' >&2; exit 1;; esac
case "$output" in /workspace/results/*) ;; *) echo 'RESULTS_OUTPUT_REQUIRED' >&2; exit 1;; esac
test -d "$input" && test ! -L "$input" && test ! -e "$output"
for name in values.before.json manifest.before.yaml hooks.before.yaml stored-release.before.private.json runtime.before.private.json; do test -f "$input/$name" && test ! -L "$input/$name"; done
node tools/deploy/i5-original17/fixture-projection.cjs "$input" "$output"
