# Mock SD Camera Publisher

This small Python helper mimics an agent that streams SD still frames into the hub via MQTT. It is handy for validating that the `mqtt-bridge` service renders live thumbnails in the web UI without having a real camera connected.

## Requirements

- Python 3.10+ (matches the hub toolchain baseline)
- `pip` or another installer to pull the dependencies listed in `requirements.txt`

## Installation

```bash
python -m venv .venv
.venv\Scripts\activate  # On PowerShell
pip install -r tools/mock-camera-publisher/requirements.txt
```

## Usage

```bash
python tools/mock-camera-publisher/main.py \
  --mqtt-url mqtt://localhost:1883 \
  --agent-id a1 \
  --camera-id cam-1 \
  --interval 0.5
```

Key options:

- `--frames-dir` `/` `--frame-path` – replay existing JPEG/PNG files instead of the generated pattern.
- `--randomize-colors` – adds randomness so consecutive frames are visually different.
- `--mqtt-username` / `--mqtt-password` – supply broker credentials if required.
- `--retain` – set the retain flag on each publish.

By default the publisher generates a 640×360 JPEG every 0.5 s, logs connection events, and attaches MQTT v5 user properties (`ts`, `fps`, `w`, `h`) that align with what the hub expects.

Stop the script with `Ctrl+C`. It traps termination signals and shuts down the MQTT client cleanly.

## Docker

If you would rather containerise the helper (without touching the hub's docker-compose setup), build the image locally:

```bash
docker build -t mock-camera tools/mock-camera-publisher
```

Then run it against your hub MQTT endpoint:

```bash
docker run --rm \
  -e MQTT_URL="mqtt://your-hub-host:1883" \
  -e MQTT_USERNAME="..." \
  -e MQTT_PASSWORD="..." \
  -e MOCK_AGENT_ID="a1" \
  -e MOCK_CAMERA_ID="cam-1" \
  -e FRAME_INTERVAL="0.5" \
  -e FRAME_RANDOMIZE_COLORS="true" \
  mock-camera
```

Environment variables recognised by the container/script:

- `MQTT_URL`, `MQTT_USERNAME`, `MQTT_PASSWORD` – broker connection.
- `MOCK_AGENT_ID`, `MOCK_CAMERA_ID` – topic segments.
- `FRAME_INTERVAL`, `FRAME_FPS`, `FRAME_WIDTH`, `FRAME_HEIGHT` – generation parameters.
- `FRAME_RANDOMIZE_COLORS` – set to `true` to vary colours each frame.
- `MOCK_FRAME_PATH`, `MOCK_FRAMES_DIR` – override the generator with one file or a directory (mount files into the container with `-v /host/path:/frames` and set `-e MOCK_FRAMES_DIR=/frames`).

Any CLI arguments supplied after the image name override these defaults, so you can further customise behaviour when needed.
