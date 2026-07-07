# syntax=docker/dockerfile:1.7
FROM node:20-alpine AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV HUSKY=0
RUN corepack enable pnpm

FROM base AS builder
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY services/mqtt-bridge/package.json services/mqtt-bridge/package.json
COPY libs/shared/package.json libs/shared/package.json
COPY tsconfig.base.json ./tsconfig.base.json
COPY docker/prune-node-runtime.sh /usr/local/bin/prune-node-runtime
RUN chmod +x /usr/local/bin/prune-node-runtime
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  pnpm install --frozen-lockfile --filter @veyviz/shared... --filter @veyviz/mqtt-bridge...
COPY libs/shared ./libs/shared
COPY services/mqtt-bridge ./services/mqtt-bridge
RUN pnpm --filter @veyviz/shared build && pnpm --filter @veyviz/mqtt-bridge build
RUN pnpm --filter @veyviz/mqtt-bridge deploy --prod /out \
  && /usr/local/bin/prune-node-runtime /out

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /out ./
USER node
EXPOSE 4000
CMD ["node", "dist/index.js"]
