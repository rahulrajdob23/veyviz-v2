# syntax=docker/dockerfile:1.7

ARG KEYCLOAK_BASE_IMAGE=quay.io/keycloak/keycloak@sha256:37dbaf6f0722c9ec246335f36e1ef8b2e6cb960f7c27e0d8c615121a3d475a85
FROM ${KEYCLOAK_BASE_IMAGE}

COPY --chown=1000:0 keycloak/themes/ /opt/keycloak/themes/
