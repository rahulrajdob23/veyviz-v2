FROM docker.io/coturn/coturn@sha256:99fe8365aa12dcb4f90346c29f07a05d35b781f8c117f31165700064e70337d9
USER 0
RUN set -eux; \
  apk upgrade --no-cache libssl3 libcrypto3 zlib gnutls bind-tools bind-libs brotli-libs; \
  check_pkg() { \
    pkg="$1"; floor="$2"; \
    ver="$(apk info -v | sed -n "s/^${pkg}-//p")"; \
    [ -n "$ver" ]; \
    case "$(apk version -t "$ver" "$floor")" in "="|">") true ;; *) false ;; esac; \
  }; \
  check_pkg libssl3 3.5.8-r0; \
  check_pkg libcrypto3 3.5.8-r0; \
  check_pkg zlib 1.4-r0; \
  check_pkg gnutls 3.8.13-r0; \
  check_pkg bind-tools 9.20.23-r0; \
  check_pkg bind-libs 9.20.23-r0; \
  check_pkg brotli-libs 1.2.1-r0
USER nobody:nogroup
