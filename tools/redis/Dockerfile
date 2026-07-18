FROM node@sha256:fb4cd12c85ee03686f6af5362a0b0d56d50c58a04632e6c0fb8363f609372293

WORKDIR /app
RUN npm install --omit=dev ioredis@5.8.2

COPY tools/redis/*.mjs /app/tools/redis/

USER node
CMD ["node", "tools/redis/trim-telemetry-streams.mjs"]
