FROM cgr.dev/chainguard/python:latest-dev@sha256:075c08ad4c1d529dfb0ee3aaeab034268c912771256132765bb0751d0dba6572

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

USER root

RUN apk upgrade --no-cache \
    && apk add --no-cache ffmpeg-8.1 && apk add --no-cache --upgrade ca-certificates-bundle python-3.14 python-3.14-base python-3.14-base-dev python-3.14-dev 'libbrotlicommon1>=1.2.0-r7' 'libbrotlidec1>=1.2.0-r7'

COPY main.py ./main.py

RUN chown -R nonroot:nonroot /app
USER nonroot

CMD ["main.py"]
