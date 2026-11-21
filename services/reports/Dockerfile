# syntax=docker/dockerfile:1.7
FROM node@sha256:7702d8aa4d5910871692af4480eb3ba86f23047a6417a44d857d06c95d060d3f AS printer-native-builder
COPY services/reports/printer/launcher.c /printer-launcher.c
COPY services/reports/printer/chromium-gate.c /chromium-gate.c
RUN apt-get update && apt-get install -y --no-install-recommends gcc libc6-dev \
  && cc -std=c11 -O2 -Wall -Wextra -Werror -o /printer-launcher /printer-launcher.c \
  && cc -std=c11 -O2 -Wall -Wextra -Werror -o /chromium-gate /chromium-gate.c
FROM node@sha256:7702d8aa4d5910871692af4480eb3ba86f23047a6417a44d857d06c95d060d3f AS builder
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV HUSKY=0
ENV NODE_OPTIONS=--max-old-space-size=768
# Install the matched headless browser only in the runner stage.
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
RUN corepack enable pnpm
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY patches ./patches
COPY services/reports/package.json services/reports/package.json
COPY libs/contracts/package.json libs/contracts/package.json
COPY libs/data-authority/package.json libs/data-authority/package.json
COPY libs/shared/package.json libs/shared/package.json
COPY tsconfig.base.json ./tsconfig.base.json
ARG PNPM_INSTALL_OPTIONS=--frozen-lockfile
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
RUN pnpm --filter @veyviz/reports deploy --prod /out
FROM node@sha256:7702d8aa4d5910871692af4480eb3ba86f23047a6417a44d857d06c95d060d3f AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright
ENV PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/opt/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell
# The service and its dependencies are built on the same pinned glibc Node base.
# Playwright 1.64.0 installs its matched Chromium 156 headless shell for PDF printing.
COPY --from=builder /out ./
COPY --from=printer-native-builder /printer-launcher /app/printer/launcher
COPY --from=printer-native-builder /chromium-gate /app/printer/chromium-gate
COPY services/reports/printer/server.mjs /app/printer/server.mjs
RUN --mount=type=bind,source=docker/prune-node-runtime.sh,target=/prune-node-runtime.sh \
  apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates libssl3 fonts-freefont-ttf fonts-dejavu-core perl-base \
  && node node_modules/playwright/cli.js install --with-deps --only-shell chromium \
  && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libssl3)" ge '3.0.22-1~deb12u2' \
  && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' perl-base)" ge '5.36.0-7+deb12u4' \
  && test -x "$PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH" \
  && test -r /usr/share/fonts/truetype/freefont/FreeSans.ttf \
  && test -r /usr/share/fonts/truetype/dejavu/DejaVuSans.ttf \
  && sh /prune-node-runtime.sh /app \
  && node -e "require('node:assert/strict').equal(typeof require('playwright').chromium.launch, 'function')" \
  && rm -rf /var/lib/apt/lists/* /var/cache/apt/*
# UID 10001 needs a writable HOME; the chart already provides a private /tmp emptyDir.
ENV HOME=/tmp
RUN --mount=type=bind,source=docker/strip-package-managers.sh,target=/strip-package-managers.sh \
  sh /strip-package-managers.sh \
  && rm -f /usr/bin/apt* /usr/bin/dpkg* /usr/sbin/dpkg* \
  && for tool in apt apt-get apt-cache apt-mark dpkg dpkg-deb dpkg-query; do ! command -v "$tool" || exit 1; done
# Keep /var/lib/dpkg/status so the existing SBOM/scanner can identify installed packages.
USER node
EXPOSE 7001
CMD ["node", "dist/services/reports/src/main.js"]
