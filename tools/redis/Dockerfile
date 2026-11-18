FROM node@sha256:2cfe8c19bd3df0192ad5dfd2e13e86567743ffa1eb614e750a706891f19606af
RUN apk add --upgrade --no-cache zlib=1.4-r0

WORKDIR /app
RUN npm install --omit=dev ioredis@5.8.2

COPY tools/redis/*.mjs /app/tools/redis/

USER node
CMD ["node", "tools/redis/trim-telemetry-streams.mjs"]
