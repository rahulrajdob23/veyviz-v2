# syntax=docker/dockerfile:1.7
FROM node@sha256:fb4cd12c85ee03686f6af5362a0b0d56d50c58a04632e6c0fb8363f609372293 AS builder
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV HUSKY=0
ENV NODE_OPTIONS=--max-old-space-size=768
RUN corepack enable pnpm
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY services/device-identity/package.json services/device-identity/package.json
COPY libs/contracts/package.json libs/contracts/package.json
COPY tsconfig.base.json ./tsconfig.base.json
COPY docker/prune-node-runtime.sh /usr/local/bin/prune-node-runtime
RUN chmod +x /usr/local/bin/prune-node-runtime
ARG PNPM_INSTALL_OPTIONS=--no-frozen-lockfile
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  pnpm install ${PNPM_INSTALL_OPTIONS} \
    --filter @veyviz/contracts... \
    --filter @veyviz/device-identity...
COPY libs/contracts ./libs/contracts
COPY services/device-identity ./services/device-identity
RUN pnpm --filter @veyviz/contracts build \
  && pnpm --filter @veyviz/device-identity build
RUN pnpm --filter @veyviz/device-identity deploy --prod /out \
  && /usr/local/bin/prune-node-runtime /out

FROM node@sha256:fb4cd12c85ee03686f6af5362a0b0d56d50c58a04632e6c0fb8363f609372293 AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /out ./
COPY --from=builder /app/services/device-identity/dist ./dist
COPY --from=builder /app/services/device-identity/migrations ./migrations
RUN --mount=type=bind,source=docker/strip-package-managers.sh,target=/strip-package-managers.sh \
  sh /strip-package-managers.sh
USER node
EXPOSE 7012
CMD ["node", "dist/main.js"]
