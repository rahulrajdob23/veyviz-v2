# syntax=docker/dockerfile:1.7
FROM node@sha256:fb4cd12c85ee03686f6af5362a0b0d56d50c58a04632e6c0fb8363f609372293 AS builder
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV HUSKY=0
ENV NODE_OPTIONS=--max-old-space-size=768
RUN corepack enable pnpm

WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY tsconfig.base.json ./tsconfig.base.json
COPY libs/runtime-config/package.json libs/runtime-config/package.json
COPY services/runtime-config-controller/package.json services/runtime-config-controller/package.json
COPY docker/prune-node-runtime.sh /usr/local/bin/prune-node-runtime
RUN chmod +x /usr/local/bin/prune-node-runtime
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  pnpm install --frozen-lockfile --filter @veyviz/runtime-config... --filter @veyviz/runtime-config-controller...

COPY libs/runtime-config ./libs/runtime-config
COPY services/runtime-config-controller ./services/runtime-config-controller
RUN pnpm --filter @veyviz/runtime-config build \
  && pnpm --filter @veyviz/runtime-config-controller build
RUN pnpm --filter @veyviz/runtime-config-controller deploy --prod --no-optional /out \
  && /usr/local/bin/prune-node-runtime /out

FROM node@sha256:fb4cd12c85ee03686f6af5362a0b0d56d50c58a04632e6c0fb8363f609372293 AS runner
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
