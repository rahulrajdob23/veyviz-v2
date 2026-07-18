# MediaMTX VM Setup (GCP)

> **Legacy/local validation only (not production).** This VM-specific setup is
> retained for historical reference. Production media runtime is deployed to
> `vevyiz-tenants` GKE through Cloud Build, Terraform, and Helm; use
> `docs/terraform-helm-product-deployment.md`.

This document describes how to run MediaMTX on a VM with a single public IP that
serves both TCP and UDP (required for WebRTC media), and how to expose WHEP over
HTTPS via a VM-level reverse proxy.

## Prerequisites

- Project: `surveillance-demo-482513`
- Region: `asia-south1`
- Zone: `asia-south1-a`
- `gcloud` authenticated and configured for the project

## 1) Reserve a static IP

```bash
gcloud config set project surveillance-demo-482513
gcloud compute addresses create mediamtx-ip --region=asia-south1
gcloud compute addresses describe mediamtx-ip --region=asia-south1 --format="get(address)"
```

Note the returned IP (example used below: `35.200.218.235`).

## 2) Create the VM using the static IP

```bash
gcloud compute instances create mediamtx-vm \
  --zone=asia-south1-a \
  --machine-type=e2-standard-2 \
  --address=35.200.218.235 \
  --image-family=debian-12 \
  --image-project=debian-cloud \
  --tags=mediamtx
```

## 3) Open firewall ports

```bash
gcloud compute firewall-rules create mediamtx-fw \
  --allow="tcp:8554,tcp:8888,tcp:8889,tcp:443,udp:8000" \
  --target-tags=mediamtx
```

## 4) Install Docker on the VM

```bash
gcloud compute ssh mediamtx-vm --zone=asia-south1-a --command \
  "sudo apt-get update && sudo apt-get install -y docker.io && sudo systemctl enable --now docker"
```

## 5) Create the MediaMTX config

Create a local file `mediamtx.yml` with the following content:

```yaml
logLevel: info
logDestinations: [stdout]

protocols: [tcp]
rtspAddress: :8554
hlsAddress: :8888
webrtcAddress: :8889
webrtcAllowOrigins: ['*']
webrtcLocalUDPAddress: :8000
webrtcAdditionalHosts:
  - '35.200.218.235'

authMethod: internal
authInternalUsers:
  - user: publisher
    pass: publisher-pass
    ips: []
    permissions:
      - action: publish
  - user: viewer
    pass: viewer-pass
    ips: []
    permissions:
      - action: read

pathDefaults:
  source: publisher
  overridePublisher: yes

paths:
  all_others:
```

Copy it to the VM:

```bash
gcloud compute scp mediamtx.yml mediamtx-vm:/tmp/mediamtx.yml --zone=asia-south1-a
```

## 6) Run MediaMTX on the VM

```bash
gcloud compute ssh mediamtx-vm --zone=asia-south1-a --command \
  "sudo mkdir -p /etc/mediamtx && \
   sudo apt-get update && sudo apt-get install -y ffmpeg jq \
   sudo mkdir -p /opt/hd-transcode /etc/hd-transcode /var/log/hd-transcode \
   sudo mv /tmp/mediamtx.yml /etc/mediamtx/mediamtx.yml && \
   sudo docker rm -f mediamtx >/dev/null 2>&1 || true && \
   sudo docker run -d --restart=unless-stopped --name mediamtx \
     -p 8554:8554/tcp \
     -p 8888:8888/tcp \
     -p 8889:8889/tcp \
     -p 8000:8000/udp \
     -v /etc/mediamtx/mediamtx.yml:/mediamtx.yml \
     bluenviron/mediamtx:latest"
```

## 7) Validate MediaMTX is up

```bash
gcloud compute ssh mediamtx-vm --zone=asia-south1-a --command \
  "sudo docker logs --tail 50 mediamtx"
```

You should see:

```
[WebRTC] listener opened on :8889 (HTTP), :8000 (ICE/UDP)
```

## 8) Expose WHEP over HTTPS (VM reverse proxy)

WHEP must be served over HTTPS to avoid mixed-content errors in the browser.
We use a VM-level reverse proxy (Caddy) with **Path-Based Routing**.

- `https://hub.veyviz.com/whep` -> `127.0.0.1:8889`

### 8.1) DNS Setup

Ensure your main domain (e.g., `hub.veyviz.com`) points to the VM IP. **No separate subdomain is required.**

### 8.2) Install Caddy on the VM (if not using Docker Compose Caddy)

```bash
gcloud compute ssh mediamtx-vm --zone=asia-south1-a --command \
  "sudo apt-get update && sudo apt-get install -y caddy"
```

### 8.3) Configure Caddy

```bash
gcloud compute ssh mediamtx-vm --zone=asia-south1-a --command \
  \"sudo tee /etc/caddy/Caddyfile >/dev/null <<'EOF'
hub.veyviz.com {
  reverse_proxy /whep* 127.0.0.1:8889
}
EOF
sudo systemctl reload caddy\"
```

Verify TLS:

```bash
curl -I https://hub.veyviz.com/whep
```

## 9) Update cluster config to use the HTTPS WHEP endpoint

Update these in `k8s_manifests/configmap.yaml`:

```
NEXT_PUBLIC_MEDIA_MTX_WHEP_BASE: 'https://hub.veyviz.com/whep'
MEDIA_MTX_WHEP_PUBLIC_BASE: 'https://hub.veyviz.com/whep'
MEDIA_MTX_RTSP_BASE: 'rtsp://viewer:viewer-pass@35.200.218.235:8554'
MEDIA_MTX_HLS_BASE: 'http://35.200.218.235:8888'
```

Apply and restart:

```bash
kubectl apply -f k8s_manifests/configmap.yaml
kubectl rollout restart deploy/web -n demo
kubectl rollout restart deploy/api-gateway -n demo
kubectl rollout restart deploy/cloud-processor -n demo
```

Rebuild the web image with the HTTPS WHEP base:

```
--build-arg NEXT_PUBLIC_MEDIA_MTX_WHEP_BASE=https://hub.veyviz.com/whep
```

## 10) Disable in-cluster MediaMTX (optional)

```bash
kubectl scale deploy/mediamtx -n demo --replicas=0
```

## Notes

- `webrtcLocalUDPAddress` is pinned to UDP 8000 to keep firewall simple.
- If you want a range, open more UDP ports and update the config accordingly.
- TURN is optional; if MediaMTX UDP works, WebRTC should connect directly.

## Redis on the MediaMTX VM (external access)

This keeps Redis on the same public IP without consuming another LB IP. Lock it
down with a firewall allowlist and a password.

### 1) Create a firewall rule for Redis

Replace the example IPs with your AI service public IPs (or a CIDR you control).

```bash
gcloud compute firewall-rules create redis-fw \
  --allow="tcp:6379" \
  --target-tags=mediamtx \
  --source-ranges="203.0.113.10/32,198.51.100.0/24"
```

### 2) Create a Redis config with auth and persistence

Create a local file `redis.conf`:

```conf
bind 0.0.0.0
protected-mode yes
port 6379
requirepass REPLACE_WITH_STRONG_PASSWORD
appendonly yes
appendfilename "appendonly.aof"
dir /data
maxmemory-policy allkeys-lru
```

Copy it to the VM:

```bash
gcloud compute scp redis.conf mediamtx-vm:/tmp/redis.conf --zone=asia-south1-a
```

### 3) Run Redis with Docker (systemd-managed by Docker restart policy)

```bash
$cmd = @"
sudo docker rm -f redis >/dev/null 2>&1 || true && \
  sudo docker run -d --restart=unless-stopped --name redis \
    -p 6379:6379/tcp \
    -v /var/lib/redis:/data \
    redis:7-alpine
"@

gcloud compute ssh mediamtx-vm `
  --zone=asia-south1-a `
  --command "$cmd"

```

### 4) Validate Redis

```bash
gcloud compute ssh mediamtx-vm --zone=asia-south1-a --command "sudo docker exec redis redis-cli ping"

#logs:
gcloud compute ssh mediamtx-vm --zone=asia-south1-a --command "sudo docker ps && sudo docker logs --tail 50 redis"

```

Expect:

```
PONG
```

### 5) Client connection example

```
redis://:REPLACE_WITH_STRONG_PASSWORD@35.200.218.235:6379/0
```

### 6) Hardening checklist

- Keep the firewall allowlist tight (no 0.0.0.0/0).
- Rotate the Redis password and update clients.
- Consider TLS (stunnel/nginx) if you need encryption over the public Internet.

## HD transcode supervisor (multiple cameras)

This setup runs on the MediaMTX VM and keeps one FFmpeg process per camera
alive. It uses three folders:

- `/etc/hd-transcode/` config files (e.g. `cameras.json`)
- `/opt/hd-transcode/` scripts (e.g. `run.sh`)
- `/var/log/hd-transcode/` per-camera logs

### 1) Install dependencies on the VM

```bash
sudo apt-get update && sudo apt-get install -y ffmpeg jq
sudo mkdir -p /opt/hd-transcode /etc/hd-transcode /var/log/hd-transcode
```

### 2) Create the cameras config (on the VM)

```bash
sudo nano /etc/hd-transcode/cameras.json
```

Example:

```json
[
  {
    "agentId": "demo_floor1",
    "cameraId": "cam-01",
    "scale": "1920:-2",
    "crf": 23,
    "gop": 50,
    "maxrate": 3000,
    "bufsize": 6000,
    "preset": "veryfast"
  }
]
```

### 3) Create the supervisor script (on the VM)

```bash
sudo nano /opt/hd-transcode/run.sh
```

```bash
#!/usr/bin/env bash
set -euo pipefail

CONFIG="/etc/hd-transcode/cameras.json"
LOG_DIR="/var/log/hd-transcode"
MEDIA_MTX="35.200.218.235"

mkdir -p "$LOG_DIR"

start_cam() {
  local agent="$1"
  local cam="$2"
  local scale="$3"
  local crf="$4"
  local gop="$5"
  local maxrate="$6"
  local bufsize="$7"
  local preset="$8"

  local in_url="rtsp://viewer:viewer-pass@${MEDIA_MTX}:8554/agents/${agent}/${cam}/hd_hevc"
  local out_url="rtsp://publisher:publisher-pass@${MEDIA_MTX}:8554/agents/${agent}/${cam}/hd"
  local log="${LOG_DIR}/${agent}_${cam}.log"

  local vf=()
  if [[ -n "${scale}" && "${scale}" != "null" ]]; then
    vf=(-vf "scale=${scale}")
  fi

  echo "[supervisor] starting ${agent}/${cam}"
  ffmpeg -hide_banner -loglevel error \
    -rtsp_transport tcp -stimeout 5000000 -fflags nobuffer -flags low_delay \
    -i "$in_url" \
    -map 0:v:0 -an \
    -c:v libx264 -preset "${preset}" -tune zerolatency \
    -crf "${crf}" -g "${gop}" \
    -profile:v baseline -level 4.1 \
    -x264-params repeat-headers=1:scenecut=0 \
    -pix_fmt yuv420p \
    "${vf[@]}" \
    -maxrate "${maxrate}k" -bufsize "${bufsize}k" \
    -f rtsp -rtsp_transport tcp "$out_url" \
    >>"$log" 2>&1 &
}

while true; do
  mapfile -t cams < <(jq -c '.[]' "$CONFIG")
  for cam in "${cams[@]}"; do
    agent=$(jq -r '.agentId' <<<"$cam")
    cid=$(jq -r '.cameraId' <<<"$cam")
    scale=$(jq -r '.scale // ""' <<<"$cam")
    crf=$(jq -r '.crf // 23' <<<"$cam")
    gop=$(jq -r '.gop // 50' <<<"$cam")
    maxrate=$(jq -r '.maxrate // 3000' <<<"$cam")
    bufsize=$(jq -r '.bufsize // 6000' <<<"$cam")
    preset=$(jq -r '.preset // "veryfast"' <<<"$cam")

    if ! pgrep -f "agents/${agent}/${cid}/hd_hevc" >/dev/null; then
      start_cam "$agent" "$cid" "$scale" "$crf" "$gop" "$maxrate" "$bufsize" "$preset"
      sleep 1
    fi
  done
  sleep 5
done
```

```bash
sudo chmod +x /opt/hd-transcode/run.sh
```

### 4) Create the systemd service (on the VM)

```bash
sudo nano /etc/systemd/system/hd-transcode.service
```

```ini
[Unit]
Description=HD Transcode Supervisor
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=/opt/hd-transcode/run.sh
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

Enable and start it:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now hd-transcode
```

View logs:

```bash
sudo journalctl -u hd-transcode -f
```

### 5) Add more cameras later

To add more cameras, append entries to `/etc/hd-transcode/cameras.json`. The
supervisor starts one FFmpeg process per entry.

Example:

```json
[
  {
    "agentId": "demo_floor1",
    "cameraId": "cam-01",
    "scale": "1920:-2",
    "crf": 23,
    "gop": 50,
    "maxrate": 3000,
    "bufsize": 6000,
    "preset": "veryfast"
  },
  {
    "agentId": "demo_floor1",
    "cameraId": "cam-02",
    "scale": "1920:-2",
    "crf": 23,
    "gop": 50,
    "maxrate": 3000,
    "bufsize": 6000,
    "preset": "veryfast"
  }
]
```

After updating the file, restart the service:

```bash
sudo systemctl restart hd-transcode
```

Folder layout on the VM:

- `/etc/hd-transcode/` config files (e.g. `cameras.json`)
- `/opt/hd-transcode/` scripts (e.g. `run.sh`)
- `/var/log/hd-transcode/` per-camera logs
