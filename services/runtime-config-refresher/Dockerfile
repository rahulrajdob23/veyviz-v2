# syntax=docker/dockerfile:1.7
FROM node@sha256:fb4cd12c85ee03686f6af5362a0b0d56d50c58a04632e6c0fb8363f609372293 AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV HUSKY=0
RUN corepack enable pnpm

FROM base AS builder
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY services/runtime-config-refresher/package.json services/runtime-config-refresher/package.json
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  pnpm install --frozen-lockfile --filter @veyviz/runtime-config-refresher...
COPY services/runtime-config-refresher ./services/runtime-config-refresher
RUN pnpm --filter @veyviz/runtime-config-refresher deploy --prod /out

FROM node@sha256:fb4cd12c85ee03686f6af5362a0b0d56d50c58a04632e6c0fb8363f609372293 AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /out ./
EXPOSE 4011
USER 10001:10001
CMD ["node", "src/main.mjs"]
