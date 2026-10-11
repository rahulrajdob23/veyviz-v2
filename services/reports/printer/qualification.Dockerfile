# syntax=docker/dockerfile:1.7
FROM node@sha256:43aeff40f4afc22e83f7589a2f37e111cff5ca84529571f1c8415bcc5fcc21b2 AS native
COPY launcher.c /launcher.c
COPY chromium-gate.c /chromium-gate.c
RUN apt-get update && apt-get install -y --no-install-recommends gcc libc6-dev \
  && cc -std=c11 -O2 -Wall -Wextra -Werror -o /launcher /launcher.c \
  && cc -std=c11 -O2 -Wall -Wextra -Werror -o /chromium-gate /chromium-gate.c
FROM asia-south1-docker.pkg.dev/veyviz-staging/veyviz/reports-service@sha256:8c68d6f11ec40f0136421e400be273585af47612edff9ba711539104dff9cf48
COPY --from=native /launcher /app/printer/launcher
COPY --from=native /chromium-gate /app/printer/chromium-gate
COPY server.mjs /app/printer/server.mjs
ENTRYPOINT ["/app/printer/launcher"]
