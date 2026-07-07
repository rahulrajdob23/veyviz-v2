#!/bin/sh
set -eu

target_dir="${1:-}"

if [ -z "${target_dir}" ] || [ ! -d "${target_dir}" ]; then
  echo "usage: $0 <runtime-dir>" >&2
  exit 1
fi

rm -rf \
  "${target_dir}/src" \
  "${target_dir}/test" \
  "${target_dir}/tests" \
  "${target_dir}/coverage" \
  "${target_dir}/.cache" \
  "${target_dir}/.turbo"

rm -f \
  "${target_dir}/Dockerfile" \
  "${target_dir}/README.md" \
  "${target_dir}/nest-cli.json" \
  "${target_dir}/tsconfig.json" \
  "${target_dir}/tsconfig.build.json" \
  "${target_dir}/tsconfig.tsbuildinfo"

if [ -d "${target_dir}/node_modules" ]; then
  find "${target_dir}/node_modules" -depth \
    \( \
      -type d \( \
        -name test -o \
        -name tests -o \
        -name "__tests__" -o \
        -name docs -o \
        -name doc -o \
        -name example -o \
        -name examples -o \
        -name coverage \
      \) -o \
      -type f \( \
        -name "*.d.ts" -o \
        -name "*.js.map" -o \
        -name "*.mjs.map" -o \
        -name "*.cjs.map" -o \
        -name "*.md" -o \
        -name "*.markdown" -o \
        -name "*.tsbuildinfo" \
      \) \
    \) -exec rm -rf {} +
fi
