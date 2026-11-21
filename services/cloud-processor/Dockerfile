FROM cgr.dev/chainguard/python@sha256:073219a510343c070f74fd1fd7100b9e599cf68eb1536be8ebd4c0b170ede589

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1 \
    VIRTUAL_ENV=/opt/venv \
    PATH=/opt/venv/bin:$PATH

WORKDIR /app

USER root

RUN apk add --no-cache --virtual .build-deps build-base ffmpeg-8.1-dev libjpeg-dev pkgconf zlib-dev \
    && apk add --no-cache \
        ffmpeg-8.1 \
        libjpeg-turbo \
        zlib \
    && apk add --no-cache --upgrade libcrypto3 libssl3 ca-certificates-bundle python-3.14 python-3.14-base python-3.14-base-dev python-3.14-dev py3.14-pip py3.14-pip-base 'libbrotlicommon1>=1.2.0-r7' 'libbrotlidec1>=1.2.0-r7' libexpat1

RUN python -m venv --without-pip /opt/venv

COPY requirements.txt ./
RUN /usr/bin/python -m pip --python /opt/venv/bin/python install --no-cache-dir --prefer-binary --no-binary av -r requirements.txt \
    && apk del .build-deps \
    && find /usr/local -type d -name "__pycache__" -prune -exec rm -rf {} + \
    && find /opt/venv -type d -name "__pycache__" -prune -exec rm -rf {} + \
    && find /usr/local -type f -name "*.pyc" -delete \
    && find /opt/venv -type f -name "*.pyc" -delete

COPY main.py ./

RUN chown -R 1000:1000 /app /opt/venv
USER 1000:1000

ENTRYPOINT ["/opt/venv/bin/python"]
CMD ["main.py"]
