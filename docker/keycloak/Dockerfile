# syntax=docker/dockerfile:1.7

ARG KEYCLOAK_BASE_IMAGE=quay.io/keycloak/keycloak@sha256:4da21f9a53bcbac1026a0d654b740a81e98e5de4c45457076acc74b4d94b1551
FROM ${KEYCLOAK_BASE_IMAGE}

COPY --chown=1000:0 keycloak/themes/ /opt/keycloak/themes/
