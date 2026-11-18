# syntax=docker/dockerfile:1.7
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
COPY services/api-gateway/package.json services/api-gateway/package.json
COPY libs/contracts/package.json libs/contracts/package.json
COPY libs/data-authority/package.json libs/data-authority/package.json
COPY libs/internal-rpc/package.json libs/internal-rpc/package.json
COPY libs/shared/package.json libs/shared/package.json
COPY tsconfig.base.json ./tsconfig.base.json
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  pnpm install --frozen-lockfile \
    --filter @veyviz/contracts... \
    --filter @veyviz/data-authority... \
    --filter @veyviz/internal-rpc... \
    --filter @veyviz/shared... \
    --filter @veyviz/api-gateway...
COPY libs/contracts ./libs/contracts
COPY libs/data-authority ./libs/data-authority
COPY libs/internal-rpc ./libs/internal-rpc
COPY libs/shared ./libs/shared
COPY services/api-gateway ./services/api-gateway
RUN pnpm --filter @veyviz/contracts build \
  && pnpm --filter @veyviz/data-authority build \
  && pnpm --filter @veyviz/internal-rpc build \
  && pnpm --filter @veyviz/shared build \
  && pnpm --filter @veyviz/api-gateway build
RUN --mount=type=bind,source=docker/prune-node-runtime.sh,target=/prune-node-runtime.sh \
  pnpm --filter @veyviz/api-gateway deploy --prod /out \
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
EXPOSE 3001
CMD ["node", "dist/main.js"]
