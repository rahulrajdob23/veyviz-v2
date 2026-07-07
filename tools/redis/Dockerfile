FROM node:20-alpine

WORKDIR /app
RUN npm install --omit=dev ioredis@5.8.2

COPY tools/redis/*.mjs /app/tools/redis/

USER node
CMD ["node", "tools/redis/trim-telemetry-streams.mjs"]
