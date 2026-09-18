FROM cgr.dev/chainguard/python:latest-dev@sha256:075c08ad4c1d529dfb0ee3aaeab034268c912771256132765bb0751d0dba6572

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

USER root

RUN apk upgrade --no-cache \
    && apk add --no-cache ffmpeg-8.1

COPY main.py ./main.py

RUN chown -R nonroot:nonroot /app
USER nonroot

CMD ["main.py"]
