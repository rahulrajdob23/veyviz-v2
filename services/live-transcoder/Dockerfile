FROM cgr.dev/chainguard/python@sha256:2c6a2e8bdeb1336cd8545d3586d1c1e5b4f7564ef00924b0447ebfbe57a549ee

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

USER root

RUN apk add --no-cache ffmpeg-8.1

COPY main.py ./main.py

RUN chown -R nonroot:nonroot /app
USER nonroot

CMD ["main.py"]
