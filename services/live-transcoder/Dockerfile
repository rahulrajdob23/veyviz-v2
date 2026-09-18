FROM cgr.dev/chainguard/python@sha256:e8525291a96a1bbd9e6e2006633b78f8105e0cdefd12e678f425ff703d73bfdf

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
