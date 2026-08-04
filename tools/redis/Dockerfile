FROM node@sha256:c610fcdfb1d5b4740dd70c284ed3cb16bb857e0f7166196e36a5501df7a3aa32

WORKDIR /app
RUN npm install --omit=dev ioredis@5.8.2

COPY tools/redis/*.mjs /app/tools/redis/

USER node
CMD ["node", "tools/redis/trim-telemetry-streams.mjs"]
