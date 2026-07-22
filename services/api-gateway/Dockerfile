# syntax=docker/dockerfile:1.7
FROM node@sha256:16e22a550f3863206a3f701448c45f7912c6896a62de43add43bb9c86130c3e2 AS builder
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

FROM node@sha256:16e22a550f3863206a3f701448c45f7912c6896a62de43add43bb9c86130c3e2 AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /out ./
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx \
  && corepack disable \
  && rm -rf /usr/local/lib/node_modules/corepack
USER node
EXPOSE 3001
CMD ["node", "dist/main.js"]
