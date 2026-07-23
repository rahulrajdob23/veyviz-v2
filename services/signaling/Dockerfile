# syntax=docker/dockerfile:1.7
FROM node@sha256:16e22a550f3863206a3f701448c45f7912c6896a62de43add43bb9c86130c3e2 AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV HUSKY=0
RUN corepack enable pnpm

FROM base AS builder
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY services/signaling/package.json services/signaling/package.json
COPY libs/shared/package.json libs/shared/package.json
COPY tsconfig.base.json ./tsconfig.base.json
COPY docker/prune-node-runtime.sh /usr/local/bin/prune-node-runtime
RUN chmod +x /usr/local/bin/prune-node-runtime
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  pnpm install --frozen-lockfile --filter @veyviz/shared... --filter @veyviz/signaling...
COPY libs/shared ./libs/shared
COPY services/signaling ./services/signaling
RUN pnpm --filter @veyviz/shared build && pnpm --filter @veyviz/signaling build
RUN pnpm --filter @veyviz/signaling deploy --prod /out \
  && /usr/local/bin/prune-node-runtime /out

FROM node@sha256:16e22a550f3863206a3f701448c45f7912c6896a62de43add43bb9c86130c3e2 AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /out ./
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx \
  && corepack disable \
  && rm -rf /usr/local/lib/node_modules/corepack
USER node
EXPOSE 5000
CMD ["node", "dist/index.js"]
