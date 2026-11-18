# Derived tailscale-operator image (synced from tailscale-full-recipe-proof.request.json)
FROM docker.io/tailscale/k8s-operator@sha256:fde2ed94fd15dbe70b0e6df47ddd7da4e62286c0aca3bc83f5eb47bf4eacb118
RUN set -eu; \
    apk info -v | grep -Ev '^zlib-' | sort > /tmp/packages.before; \
    sha256sum /usr/local/bin/* > /tmp/binaries.before; \
    apk add --no-cache zlib=1.4-r0; \
    apk info -v | grep -Ev '^zlib-' | sort > /tmp/packages.after; \
    cmp /tmp/packages.before /tmp/packages.after; \
    sha256sum -c /tmp/binaries.before; \
    apk info -v | grep -Fx 'zlib-1.4-r0'; \
    rm /tmp/packages.before /tmp/packages.after /tmp/binaries.before
