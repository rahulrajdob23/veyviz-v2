FROM docker.io/tailscale/tailscale:v1.102.4@sha256:9482efa70e5e37180a74ad17e01fb0a43ec4b629cdde1a28a9fb79597bca63e2

# Inherit the vendor runtime config and binaries; change only the two TLS packages.
RUN set -eu; \
    apk info -v | grep -Ev '^lib(crypto|ssl)3-' | sort > /tmp/packages.before; \
    sha256sum /usr/local/bin/* > /tmp/binaries.before; \
    apk add --upgrade --no-cache libcrypto3=3.5.9-r0 libssl3=3.5.9-r0; \
    apk info -v | grep -Ev '^lib(crypto|ssl)3-' | sort > /tmp/packages.after; \
    cmp /tmp/packages.before /tmp/packages.after; \
    sha256sum -c /tmp/binaries.before; \
    test "$(apk info -v libcrypto3)" = 'libcrypto3-3.5.9-r0'; \
    test "$(apk info -v libssl3)" = 'libssl3-3.5.9-r0'; \
    rm /tmp/packages.before /tmp/packages.after /tmp/binaries.before
