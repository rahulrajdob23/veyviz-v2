# syntax=docker/dockerfile:1.7
FROM node@sha256:c610fcdfb1d5b4740dd70c284ed3cb16bb857e0f7166196e36a5501df7a3aa32 AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV HUSKY=0
RUN corepack enable pnpm

FROM base AS builder
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY patches ./patches
COPY services/runtime-config-refresher/package.json services/runtime-config-refresher/package.json
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  pnpm install --frozen-lockfile --filter @veyviz/runtime-config-refresher...
COPY services/runtime-config-refresher ./services/runtime-config-refresher
RUN pnpm --filter @veyviz/runtime-config-refresher deploy --prod /out

FROM node@sha256:c610fcdfb1d5b4740dd70c284ed3cb16bb857e0f7166196e36a5501df7a3aa32 AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /out ./
EXPOSE 4011
# Deliberately no USER directive. This service ships only in the local VM compose
# profile -- it has no manifest anywhere under deploy/ -- and there it creates and
# renames generated files inside host bind mounts (./docker/vernemq,
# ./runtime/generated) and talks to /var/run/docker.sock. Compose sets no matching
# ownership, no docker socket gid and no group_add, so a non-root USER here breaks
# reconciliation on a Linux VM. Add one only together with that compose work.
CMD ["node", "src/main.mjs"]
