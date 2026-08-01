# syntax=docker/dockerfile:1.7
FROM node@sha256:fb4cd12c85ee03686f6af5362a0b0d56d50c58a04632e6c0fb8363f609372293 AS builder
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV HUSKY=0
ENV NODE_OPTIONS=--max-old-space-size=768
RUN corepack enable pnpm
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY services/mobile-experience/package.json services/mobile-experience/package.json
COPY libs/shared/package.json libs/shared/package.json
COPY libs/contracts/package.json libs/contracts/package.json
COPY tsconfig.base.json ./tsconfig.base.json
ARG PNPM_INSTALL_OPTIONS=--no-frozen-lockfile
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  pnpm install ${PNPM_INSTALL_OPTIONS} \
    --filter @veyviz/contracts... \
    --filter @veyviz/shared... \
    --filter @veyviz/mobile-experience...
COPY libs/contracts ./libs/contracts
COPY libs/shared ./libs/shared
COPY services/mobile-experience ./services/mobile-experience
RUN pnpm --filter @veyviz/contracts build \
  && pnpm --filter @veyviz/shared build \
  && pnpm --filter @veyviz/mobile-experience build
RUN --mount=type=bind,source=docker/prune-node-runtime.sh,target=/prune-node-runtime.sh \
  pnpm --filter @veyviz/mobile-experience deploy --prod /out \
  && sh /prune-node-runtime.sh /out

FROM node@sha256:fb4cd12c85ee03686f6af5362a0b0d56d50c58a04632e6c0fb8363f609372293 AS runner
# This image is still on the older node base; api-gateway and signaling moved to a
# newer one (node@sha256:16e22a55...) that already carries the OpenSSL fix. These
# exact versions are pinned rather than floated so an unavailable package fails the
# build loudly instead of quietly resolving to an unpatched one. Whether the newer
# base can simply be adopted here is unverified — it needs a real build to settle.
RUN apk add --no-cache \
      'libcrypto3=3.5.7-r0' \
      'libssl3=3.5.7-r0'

WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder --chown=10001:10001 /out ./
COPY --from=builder --chown=10001:10001 /app/services/mobile-experience/dist ./dist
RUN --mount=type=bind,source=docker/strip-package-managers.sh,target=/strip-package-managers.sh \
  sh /strip-package-managers.sh
USER 10001:10001
EXPOSE 7001
CMD ["node", "dist/main.js"]
