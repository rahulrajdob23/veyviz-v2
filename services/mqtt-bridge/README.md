# MQTT Topic Contract (SD Live)

All topics are tenant-aware later; for now we omit tenant prefixes.

**Frame (binary JPEG)**

- Topic: `agents/{agentId}/cameras/{camId}/sd/frame`
- Payload: raw JPEG bytes
- MQTT v5 user properties (optional): `ts`, `w`, `h`, `fps` (strings)

**State (JSON)**

- Topic: `agents/{agentId}/cameras/{camId}/state`
- Payload: `{"online":true|false,"fps":number,"bitrate":number,"errors":number}`

**PTZ command (JSON; future)**

- Topic: `agents/{agentId}/cameras/{camId}/ptz/cmd`
- Payload: `{"action":"up|down|left|right|zoom_in|zoom_out|stop","speed":0..1,"duration":ms}`

WebSocket endpoints (provided by mqtt-bridge):

- `/ws/sd?cameraId=camId` (binary JPEG frames)
- `/ws/state` (broadcast JSON state updates)

Example (aligns with web mock data):

- Camera tile labelled “Camera 1” uses `camId = cam-1`
- Publish state: `agents/a1/cameras/cam-1/state`
- Publish frame: `agents/a1/cameras/cam-1/sd/frame`

Backpressure: per-client queue max 5 frames; **drop oldest** if slow.
Metrics: `/metrics` Prometheus text format; `/healthz` JSON.
