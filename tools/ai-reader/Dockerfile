FROM bluenviron/mediamtx:1.15.5@sha256:59aaad04627c7c8f40ceb01a5ff1c43f91e01939da147c3419f1aaa0c78d6cf5 AS media
FROM python:3.12-slim@sha256:2f17fc044b579bab302c2e8054d3a686e2cb9a83de48e70534b94cd8ebbe06a9
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/* \
    && useradd --uid 10001 --create-home reader
COPY --from=media /mediamtx /usr/local/bin/mediamtx
COPY reader.py /opt/veyviz/reader.py
LABEL org.opencontainers.image.version="0.2.0"
USER reader
ENTRYPOINT ["python", "/opt/veyviz/reader.py"]
