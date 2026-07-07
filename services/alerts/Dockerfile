# syntax=docker/dockerfile:1.7
FROM node:20-alpine AS builder
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV HUSKY=0
ENV NODE_OPTIONS=--max-old-space-size=768
RUN corepack enable pnpm
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY services/alerts/package.json services/alerts/package.json
COPY libs/contracts/package.json libs/contracts/package.json
COPY libs/shared/package.json libs/shared/package.json
COPY tsconfig.base.json ./tsconfig.base.json
COPY docker/prune-node-runtime.sh /usr/local/bin/prune-node-runtime
RUN chmod +x /usr/local/bin/prune-node-runtime
ARG PNPM_INSTALL_OPTIONS=--no-frozen-lockfile
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  pnpm install ${PNPM_INSTALL_OPTIONS} --filter @veyviz/contracts... --filter @veyviz/shared... --filter @veyviz/alerts...
COPY libs/contracts ./libs/contracts
COPY libs/shared ./libs/shared
COPY services/alerts ./services/alerts
RUN pnpm --filter @veyviz/contracts build && pnpm --filter @veyviz/shared build && pnpm --filter @veyviz/alerts build
RUN pnpm --filter @veyviz/alerts deploy --prod --no-optional /out \
  && /usr/local/bin/prune-node-runtime /out

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /out ./
USER node
EXPOSE 7001
CMD ["node", "dist/main.js"]
