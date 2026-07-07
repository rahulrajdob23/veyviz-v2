FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

COPY requirements.txt .

RUN pip install --no-cache-dir -r requirements.txt

COPY main.py .

# Default environment; override via `docker run -e`
ENV MQTT_URL=mqtt://mqtt:1885 \
    MOCK_AGENT_ID=8dbad435-3474-4083-a53a-2e4530430c27 \
    MOCK_CAMERA_ID=cam-1 \
    FRAME_INTERVAL=0.5 \
    FRAME_FPS=2.0 \
    FRAME_WIDTH=640 \
    FRAME_HEIGHT=360

RUN useradd -m appuser && chown -R appuser:appuser /app
USER appuser

ENTRYPOINT ["python", "main.py"]
