#!/bin/sh
# Removes every package manager from a production runner stage.
#
# Nothing in this repo starts through one -- every CMD is `node <entrypoint>`
# and no Kubernetes probe or lifecycle hook shells out to a package manager --
# so what is left behind is only attack surface: anything that gets a shell in a
# running container can install and execute arbitrary packages with it.
#
# This exits non-zero if any of them is still on PATH afterwards. That is the
# point of the script existing rather than a `rm -f` list pasted into each
# Dockerfile: `rm -f` on a path the base image has moved succeeds silently and
# ships an image with npm in it. The Node base has moved these before (yarn
# lives under /opt, corepack shims are created by `corepack enable`), so the
# next base bump must break the build instead.
set -eu

rm -rf \
  /usr/local/lib/node_modules/npm \
  /usr/local/lib/node_modules/corepack \
  /opt/yarn-v*

rm -f \
  /usr/local/bin/npm \
  /usr/local/bin/npx \
  /usr/local/bin/corepack \
  /usr/local/bin/pnpm \
  /usr/local/bin/pnpx \
  /usr/local/bin/yarn \
  /usr/local/bin/yarnpkg

survivors=''
for tool in npm npx corepack pnpm pnpx yarn yarnpkg; do
  if command -v "${tool}" >/dev/null 2>&1; then
    survivors="${survivors} ${tool}=$(command -v "${tool}")"
  fi
done

if [ -n "${survivors}" ]; then
  echo "strip-package-managers: still on PATH after removal:${survivors}" >&2
  echo "strip-package-managers: the base image moved these; update this script." >&2
  exit 1
fi
