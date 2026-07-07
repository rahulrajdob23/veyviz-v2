FROM alpine:3.20

RUN apk add --no-cache socat

COPY docker/internal-tls-proxy/entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

ENTRYPOINT ["/entrypoint.sh"]
