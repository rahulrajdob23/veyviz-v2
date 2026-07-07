# syntax=docker/dockerfile:1.7
FROM node:20-alpine AS builder
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV HUSKY=0
ENV NODE_OPTIONS=--max-old-space-size=768
RUN corepack enable pnpm
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY services/forensics/package.json services/forensics/package.json
COPY libs/shared/package.json libs/shared/package.json
COPY tsconfig.base.json ./tsconfig.base.json
COPY docker/prune-node-runtime.sh /usr/local/bin/prune-node-runtime
RUN chmod +x /usr/local/bin/prune-node-runtime
ARG PNPM_INSTALL_OPTIONS=--no-frozen-lockfile
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  pnpm install ${PNPM_INSTALL_OPTIONS} --config.auto-install-peers=false --filter @veyviz/shared... --filter @veyviz/forensics...
COPY libs/shared ./libs/shared
COPY services/forensics ./services/forensics
RUN pnpm --filter @veyviz/shared build && pnpm --filter @veyviz/forensics build
RUN pnpm --config.auto-install-peers=false --filter @veyviz/forensics deploy --prod /out \
  && /usr/local/bin/prune-node-runtime /out

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /out ./
USER node
EXPOSE 7001
CMD ["node", "dist/main.js"]
