# Derived tailscale-proxy image (synced from tailscale-full-recipe-proof.request.json)
FROM docker.io/tailscale/tailscale@sha256:91b7c58cbce2f1273f1d76046892fcd45b8cdd5efe70a45c8ede53d041e89688
RUN set -eu; \
    apk info -v | grep -Ev '^zlib-' | sort > /tmp/packages.before; \
    sha256sum /usr/local/bin/* > /tmp/binaries.before; \
    apk add --no-cache zlib=1.4-r0; \
    apk info -v | grep -Ev '^zlib-' | sort > /tmp/packages.after; \
    cmp /tmp/packages.before /tmp/packages.after; \
    sha256sum -c /tmp/binaries.before; \
    apk info -v | grep -Fx 'zlib-1.4-r0'; \
    rm /tmp/packages.before /tmp/packages.after /tmp/binaries.before
