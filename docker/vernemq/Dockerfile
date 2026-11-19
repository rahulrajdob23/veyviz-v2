ARG VERNEMQ_BASE_IMAGE=docker.io/vernemq/vernemq@sha256:8dd22d25b24d2876298b65ca5649e5c8410b0efc38d588df76b5ca9e948d34af
FROM ${VERNEMQ_BASE_IMAGE}

# The pinned vendor image is Alpine-based and is rebuilt infrequently. Refresh the
# packages that terminate device TLS and run the broker before this image is scanned,
# signed, and admitted to the release. Keep the runtime identity aligned with the
# chart's runAsUser/runAsGroup contract after the build-only privileged step.
USER root
RUN apk add --upgrade --no-cache libcrypto3 libssl3 erlang zlib 'curl>=8.14.1-r4' 'libcurl>=8.14.1-r4' \
  && apk info -e 'curl>=8.14.1-r4' 'libcurl>=8.14.1-r4'
USER 10000:10000
