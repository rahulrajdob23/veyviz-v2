FROM cgr.dev/chainguard/python@sha256:5128c3823542cfb27fd83c42ef9ee3bbbf3fdd0eb9190802e5fc119974c5f776

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

USER root

RUN apk add --no-cache ffmpeg-8.1

COPY main.py ./main.py

RUN chown -R nonroot:nonroot /app
USER nonroot

CMD ["main.py"]
