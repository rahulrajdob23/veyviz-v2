# syntax=docker/dockerfile:1.7

ARG KEYCLOAK_BASE_IMAGE=quay.io/keycloak/keycloak@sha256:3c61867657b3f649a804e2e506168a6fa87dd872324ae99f92c4d02bb3f3b4d4
FROM ${KEYCLOAK_BASE_IMAGE}

# Refresh the UBI pcre2 runtime packages at build time. The Keycloak vendor
# image can lag the current fixed package even when the application release is
# current; carrying the vulnerable package would fail the release gate.
USER 0
RUN microdnf update -y pcre2 pcre2-syntax \
    && microdnf clean all
USER 1000

COPY --chown=1000:0 keycloak/themes/ /opt/keycloak/themes/
