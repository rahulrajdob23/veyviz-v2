# syntax=docker/dockerfile:1.7
FROM node@sha256:c610fcdfb1d5b4740dd70c284ed3cb16bb857e0f7166196e36a5501df7a3aa32 AS builder
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV HUSKY=0
ENV NODE_OPTIONS=--max-old-space-size=768
# The runtime uses Alpine's own Chromium (see the runner stage). Playwright's
# bundled browser downloads are glibc-only and cannot run here, so never fetch
# them: they would add ~270 MB of unusable binaries to the build.
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
RUN corepack enable pnpm
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY services/reports/package.json services/reports/package.json
COPY libs/contracts/package.json libs/contracts/package.json
COPY libs/data-authority/package.json libs/data-authority/package.json
COPY libs/shared/package.json libs/shared/package.json
COPY tsconfig.base.json ./tsconfig.base.json
ARG PNPM_INSTALL_OPTIONS=--no-frozen-lockfile
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  pnpm install ${PNPM_INSTALL_OPTIONS} \
    --filter @veyviz/contracts... \
    --filter @veyviz/data-authority... \
    --filter @veyviz/shared... \
    --filter @veyviz/reports...
COPY libs/contracts ./libs/contracts
COPY libs/data-authority ./libs/data-authority
COPY libs/shared ./libs/shared
COPY services/reports ./services/reports
RUN pnpm --filter @veyviz/contracts build \
  && pnpm --filter @veyviz/data-authority build \
  && pnpm --filter @veyviz/shared build \
  && pnpm --filter @veyviz/reports build
RUN --mount=type=bind,source=docker/prune-node-runtime.sh,target=/prune-node-runtime.sh \
  pnpm --filter @veyviz/reports deploy --prod /out \
  && sh /prune-node-runtime.sh /out

FROM node@sha256:c610fcdfb1d5b4740dd70c284ed3cb16bb857e0f7166196e36a5501df7a3aa32 AS runner
RUN apk add --no-cache \
      'libcrypto3=3.5.9-r0' \
      'libssl3=3.5.9-r0'
WORKDIR /app
ENV NODE_ENV=production
# The enterprise report is an HTML design printed to PDF by Chromium. Without a
# Chromium in this image the service used to fall back to a plain PDFKit
# document and say nothing, so customers received a document nobody designed.
# Alpine's musl Chromium is used because the base image is Alpine and
# Playwright's own glibc browser builds cannot run on it; Playwright drives it
# over CDP through PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH.
# Unpinned on purpose: apk drops old Chromium revisions, so a pinned version
# breaks the build within months. The startup probe in src/main.ts renders a
# real PDF at boot, so an incompatible Chromium fails the pod at deploy time
# instead of degrading customer reports.
RUN apk add --no-cache chromium nss freetype harfbuzz ttf-freefont
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
ENV PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium-browser
# Chromium needs a writable HOME or it cannot start at all. The chart runs every
# first-party container as runAsUser 10001, which has no /etc/passwd entry here,
# so HOME resolves to `/`. Chromium derives its crash-dumps directory from HOME,
# fails to create /.config, and then hands chrome_crashpad_handler an empty
# --database=, which the handler rejects; the browser dies on SIGTRAP and the
# boot-time render probe in src/main.ts takes the pod down with
# "this image cannot launch Chromium". Nothing in the message mentions HOME.
# Measured against this exact image 2026-08-05: uid 10001 fails and the image's
# own `node` uid succeeds on an otherwise identical run, with and without a
# read-only root filesystem, so the uid is the variable and read-only root is
# not. /tmp is the emptyDir the pod already mounts and the only writable path
# under readOnlyRootFilesystem: true.
ENV HOME=/tmp
COPY --from=builder /out ./
RUN --mount=type=bind,source=docker/strip-package-managers.sh,target=/strip-package-managers.sh \
  sh /strip-package-managers.sh
USER node
EXPOSE 7001
CMD ["node", "dist/services/reports/src/main.js"]
