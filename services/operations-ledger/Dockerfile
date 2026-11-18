# syntax=docker/dockerfile:1.7
FROM node@sha256:0e5f906573693feaa1e21057ebdcfdb5bd5021f050b2dc7c9deceb629c7da2a8 AS capture-clock
WORKDIR /clock
COPY services/analytics/src/native/capture-clock-sample.c ./
RUN cc -std=c11 -O2 -Wall -Wextra -Werror -static capture-clock-sample.c -o capture-clock-sample

FROM node@sha256:2cfe8c19bd3df0192ad5dfd2e13e86567743ffa1eb614e750a706891f19606af AS builder
RUN apk add --upgrade --no-cache zlib=1.4-r0
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV HUSKY=0
ENV NODE_OPTIONS=--max-old-space-size=768
RUN corepack enable pnpm
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY patches ./patches
COPY services/operations-ledger/package.json services/operations-ledger/package.json
COPY libs/contracts/package.json libs/contracts/package.json
COPY libs/shared/package.json libs/shared/package.json
COPY tsconfig.base.json ./tsconfig.base.json
ARG PNPM_INSTALL_OPTIONS=--no-frozen-lockfile
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  pnpm install ${PNPM_INSTALL_OPTIONS} \
    --filter @veyviz/contracts... \
    --filter @veyviz/shared... \
    --filter @veyviz/operations-ledger...
COPY libs/contracts ./libs/contracts
COPY libs/shared ./libs/shared
COPY services/operations-ledger ./services/operations-ledger
RUN pnpm --filter @veyviz/contracts build \
  && pnpm --filter @veyviz/shared build \
  && pnpm --filter @veyviz/operations-ledger build
RUN --mount=type=bind,source=docker/prune-node-runtime.sh,target=/prune-node-runtime.sh \
  pnpm --filter @veyviz/operations-ledger deploy --prod /out \
  && sh /prune-node-runtime.sh /out

FROM node@sha256:2cfe8c19bd3df0192ad5dfd2e13e86567743ffa1eb614e750a706891f19606af AS runner
RUN apk add --upgrade --no-cache zlib=1.4-r0
RUN apk add --no-cache \
      'libcrypto3=3.5.9-r0' \
      'libssl3=3.5.9-r0'
WORKDIR /app
ARG LEDGER_FACT_RESERVATIONS_ENABLED=false
RUN case "$LEDGER_FACT_RESERVATIONS_ENABLED" in true|false) ;; *) echo "LEDGER_FACT_RESERVATIONS_ENABLED must be true or false" >&2; exit 1 ;; esac
ENV LEDGER_FACT_RESERVATIONS_ENABLED=$LEDGER_FACT_RESERVATIONS_ENABLED
ENV NODE_ENV=production
# `pnpm deploy --prod /out` already carries dist/, so copying it again only
# duplicated those bytes into a second layer.
COPY --from=builder --chown=10001:10001 /out ./
COPY --from=capture-clock --chmod=0555 /clock/capture-clock-sample /app/bin/capture-clock-sample
RUN --mount=type=bind,source=docker/strip-package-managers.sh,target=/strip-package-managers.sh \
  sh /strip-package-managers.sh
USER 10001:10001
EXPOSE 3000 7001
CMD ["node", "dist/main.js"]
