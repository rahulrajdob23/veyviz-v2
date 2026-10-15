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
COPY services/integration-dispatcher/package.json services/integration-dispatcher/package.json
ARG PNPM_INSTALL_OPTIONS=--no-frozen-lockfile
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  pnpm install ${PNPM_INSTALL_OPTIONS} --filter @veyviz/integration-dispatcher...
COPY services/integration-dispatcher ./services/integration-dispatcher
RUN pnpm --filter @veyviz/integration-dispatcher deploy --prod /out

FROM node@sha256:c610fcdfb1d5b4740dd70c284ed3cb16bb857e0f7166196e36a5501df7a3aa32 AS runner
RUN apk add --no-cache \
      'libcrypto3=3.5.9-r0' \
      'libssl3=3.5.9-r0'
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /out ./
RUN --mount=type=bind,source=docker/strip-package-managers.sh,target=/strip-package-managers.sh \
  sh /strip-package-managers.sh
EXPOSE 4012
USER 10001:10001
CMD ["node", "src/main.mjs"]
