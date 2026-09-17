FROM cgr.dev/chainguard/python@sha256:a024538d3fc47b6c7bdd9d8afe539e2e3a6811dad14bee4d32293be5f29e6734

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1 \
    VIRTUAL_ENV=/opt/venv \
    PATH=/opt/venv/bin:$PATH

WORKDIR /app

USER root

RUN python -m venv /opt/venv \
    && apk add --no-cache --virtual .build-deps build-base ffmpeg-8.1-dev libjpeg-dev pkgconf zlib-dev \
    && apk add --no-cache \
        ffmpeg-8.1 \
        libjpeg-turbo \
        zlib \
        'libcrypto3=3.5.8-r0' \
        'libssl3=3.5.8-r0'

COPY requirements.txt ./
RUN pip install --no-cache-dir --prefer-binary --no-binary av -r requirements.txt \
    && apk del .build-deps \
    && python -m pip uninstall -y pip setuptools wheel \
    && find /usr/local -type d -name "__pycache__" -prune -exec rm -rf {} + \
    && find /opt/venv -type d -name "__pycache__" -prune -exec rm -rf {} + \
    && find /usr/local -type f -name "*.pyc" -delete \
    && find /opt/venv -type f -name "*.pyc" -delete

COPY main.py ./

RUN chown -R 1000:1000 /app /opt/venv
USER 1000:1000

ENTRYPOINT ["/opt/venv/bin/python"]
CMD ["main.py"]
