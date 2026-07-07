# syntax=docker/dockerfile:1.7
FROM node:20-alpine AS builder
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV HUSKY=0
ENV NODE_OPTIONS=--max-old-space-size=768
RUN corepack enable pnpm

WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY services/api-gateway/package.json services/api-gateway/package.json
COPY libs/contracts/package.json libs/contracts/package.json
COPY libs/internal-rpc/package.json libs/internal-rpc/package.json
COPY libs/shared/package.json libs/shared/package.json
COPY tsconfig.base.json ./tsconfig.base.json
COPY docker/prune-node-runtime.sh /usr/local/bin/prune-node-runtime
RUN chmod +x /usr/local/bin/prune-node-runtime
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  pnpm install --frozen-lockfile \
    --filter @veyviz/contracts... \
    --filter @veyviz/internal-rpc... \
    --filter @veyviz/shared... \
    --filter @veyviz/api-gateway...
COPY libs/contracts ./libs/contracts
COPY libs/internal-rpc ./libs/internal-rpc
COPY libs/shared ./libs/shared
COPY services/api-gateway ./services/api-gateway
RUN pnpm --filter @veyviz/contracts build \
  && pnpm --filter @veyviz/internal-rpc build \
  && pnpm --filter @veyviz/shared build \
  && pnpm --filter @veyviz/api-gateway build
RUN pnpm --filter @veyviz/api-gateway deploy --prod /out \
  && sh /usr/local/bin/prune-node-runtime /out

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /out ./
USER node
EXPOSE 3001
CMD ["node", "dist/main.js"]
