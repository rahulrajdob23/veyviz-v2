# syntax=docker/dockerfile:1.7

ARG KEYCLOAK_BASE_IMAGE=quay.io/keycloak/keycloak@sha256:3c61867657b3f649a804e2e506168a6fa87dd872324ae99f92c4d02bb3f3b4d4
FROM ${KEYCLOAK_BASE_IMAGE}

COPY --chown=1000:0 keycloak/themes/ /opt/keycloak/themes/
