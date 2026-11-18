# syntax=docker/dockerfile:1.7
FROM node@sha256:2cfe8c19bd3df0192ad5dfd2e13e86567743ffa1eb614e750a706891f19606af AS base
RUN apk add --upgrade --no-cache zlib=1.4-r0
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV HUSKY=0
RUN corepack enable pnpm

FROM base AS builder
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY patches ./patches
COPY services/mqtt-bridge/package.json services/mqtt-bridge/package.json
COPY libs/shared/package.json libs/shared/package.json
COPY libs/contracts/package.json libs/contracts/package.json
COPY tsconfig.base.json ./tsconfig.base.json
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  pnpm install --frozen-lockfile --filter @veyviz/shared... --filter @veyviz/mqtt-bridge...
COPY libs/shared ./libs/shared
COPY libs/contracts ./libs/contracts
COPY services/mqtt-bridge ./services/mqtt-bridge
RUN pnpm --filter @veyviz/contracts build && pnpm --filter @veyviz/shared build && pnpm --filter @veyviz/mqtt-bridge build
RUN --mount=type=bind,source=docker/prune-node-runtime.sh,target=/prune-node-runtime.sh \
  pnpm --filter @veyviz/mqtt-bridge deploy --prod /out \
  && sh /prune-node-runtime.sh /out

FROM node@sha256:2cfe8c19bd3df0192ad5dfd2e13e86567743ffa1eb614e750a706891f19606af AS runner
RUN apk add --upgrade --no-cache zlib=1.4-r0
RUN apk add --no-cache \
      'libcrypto3=3.5.9-r0' \
      'libssl3=3.5.9-r0'
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /out ./
RUN --mount=type=bind,source=docker/strip-package-managers.sh,target=/strip-package-managers.sh \
  sh /strip-package-managers.sh
USER node
EXPOSE 4000
CMD ["node", "dist/index.js"]
