FROM docker.io/tailscale/k8s-operator:v1.102.4@sha256:66e938061c396ec161bd378d6bd105a5df303265eeb666f38a8d63818122be87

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
