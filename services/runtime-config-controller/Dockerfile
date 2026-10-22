# syntax=docker/dockerfile:1.7
FROM node@sha256:c610fcdfb1d5b4740dd70c284ed3cb16bb857e0f7166196e36a5501df7a3aa32 AS builder
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV HUSKY=0
ENV NODE_OPTIONS=--max-old-space-size=768
RUN corepack enable pnpm

WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY patches ./patches
COPY tsconfig.base.json ./tsconfig.base.json
COPY libs/runtime-config/package.json libs/runtime-config/package.json
COPY libs/contracts/package.json libs/contracts/package.json
COPY libs/shared/package.json libs/shared/package.json
COPY services/runtime-config-controller/package.json services/runtime-config-controller/package.json
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  pnpm install --frozen-lockfile --filter @veyviz/runtime-config... --filter @veyviz/runtime-config-controller...

COPY libs/runtime-config ./libs/runtime-config
COPY libs/contracts ./libs/contracts
COPY libs/shared ./libs/shared
COPY services/runtime-config-controller ./services/runtime-config-controller
RUN pnpm --filter @veyviz/runtime-config build \
  && pnpm --filter @veyviz/shared build \
  && pnpm --filter @veyviz/contracts build \
  && pnpm --filter @veyviz/runtime-config-controller build
RUN --mount=type=bind,source=docker/prune-node-runtime.sh,target=/prune-node-runtime.sh \
  pnpm --filter @veyviz/runtime-config-controller deploy --prod --no-optional /out \
  && sh /prune-node-runtime.sh /out

FROM node@sha256:c610fcdfb1d5b4740dd70c284ed3cb16bb857e0f7166196e36a5501df7a3aa32 AS runner
RUN apk add --no-cache \
      'libcrypto3=3.5.9-r0' \
      'libssl3=3.5.9-r0'
WORKDIR /app
ENV NODE_ENV=production
RUN addgroup -S -g 10001 veyviz \
  && adduser -S -D -H -u 10001 -G veyviz veyviz
COPY --from=builder --chown=10001:10001 /out ./
RUN --mount=type=bind,source=docker/strip-package-managers.sh,target=/strip-package-managers.sh \
  sh /strip-package-managers.sh
USER 10001:10001
EXPOSE 4012
CMD ["node", "dist/main.js"]
