# Veyviz direct AI reader 0.2.0

One helper process, one service-client identity and one MediaMTX child process
serve multiple cameras. Each camera has its own authorization lease, reconnect
loop and local RTSP path. No transcoding or automatic cloud fallback.

## 1. Grant access in Veyviz

1. Sign in as tenant administrator. Open **System Settings → Service clients**.
2. Register one active client for this AI host/recorder. Enable **Self cert rotation**.
3. In **Access Control**, bind the client to a role granting `camera.streams.read`
   for each required camera. Do not give global access just to simplify setup.
4. In **Topology → Cameras**, enable **AI HD**, choose **Direct**, and include
   this client in each camera's allowed-client list. Preserve existing clients.
5. Create its bootstrap/enrollment package. Keep the token private; enrollment
   uses it once to generate a machine certificate. Your admin password is not
   a stream credential.

No Hub or Pi software deployment is needed for this helper update. Existing
Hub/connector AI-session support and listener readiness are prerequisites.

## 2. Connect the host to the Pi

The AI host must reach the connector's advertised private RTSP listener through
Tailscale or an already secured routed network. Veyviz registration does not
join Tailscale. The network administrator grants the AI host access to the
connector's configured RTSP port. See `tailscale-grants.example.json`.

## 3. Configure all cameras once

Copy `config.example.json` outside the repository. Set actual tenant/client/agent
IDs; camera display names are not IDs. `agentId` at the top applies to every
camera unless a camera overrides it. `path` defaults to `cameraId`; use unique
paths for cameras on different connectors that share an ID.

```json
{
  "ingestOrigin": "https://ingest-staging.veyviz.com/ingest-api",
  "tenantId": "gated-community",
  "clientId": "windows-local-recorder",
  "agentId": "kgf-studio",
  "stateDirectory": "E:/Quadbridge/Veyviz/Recorder/private/state",
  "mediaMtxBinary": "E:/Quadbridge/Veyviz/Recorder/mediamtx.exe",
  "bind": "127.0.0.1:18554",
  "apiBind": "127.0.0.1:19997",
  "cameras": [
    { "cameraId": "cam-01" },
    { "cameraId": "cam-02" },
    { "cameraId": "cam-03" },
    { "cameraId": "cam-04" },
    { "cameraId": "cam-05" }
  ]
}
```

`ingestOrigin` includes the deployed `/ingest-api` prefix. Set `bootstrapEndpoint`
from your enrollment package if it specifies a separate endpoint. Never put the
bootstrap token in this config. Restrict the state/config folder to its owner
(Windows NTFS ACL; Linux directory0700/files0600). Use one running helper per
state directory. All paths share one generated local reader credential: give
it only to applications authorized for **all configured cameras**.

## 4. Enroll once, start once

Requires Python3.12+, OpenSSL and MediaMTX. Real-media verification for0.2.0 used
Windows MediaMTX1.18.2; the container pins1.15.5 and requires its own platform
verification before rollout. FFmpeg/VLC are consumers, not helper dependencies.

Windows PowerShell, with Python/OpenSSL on PATH:

```powershell
# Import the package token into VEYVIZ_BOOTSTRAP_TOKEN privately first.
python reader.py enroll --config E:/Quadbridge/Veyviz/Recorder/private/config.json
Remove-Item Env:VEYVIZ_BOOTSTRAP_TOKEN
python reader.py run --config E:/Quadbridge/Veyviz/Recorder/private/config.json
```

Keep the last command running. **Ctrl+C stops all helper feeds cleanly.** Starting
it again reconnects all configured cameras. Do not start one command per camera.
An already enrolled host reuses its identity; no new enrollment is needed.

Linux: `sudo ./install.sh`, set paths to `/var/lib/veyviz-ai-reader` and your
installed `mediamtx`, install config at `/etc/veyviz-ai-reader/config.json` owned
by `veyviz-ai-reader`, enroll as that service user, then:

```sh
sudo systemctl enable --now veyviz-ai-reader
sudo systemctl stop veyviz-ai-reader   # stop all feeds
sudo systemctl start veyviz-ai-reader  # start all feeds
```

Container: build `docker build -t veyviz-ai-reader:0.2.0 .`, mount a writable state
volume owned by UID10001 and a read-only config. Use `stateDirectory:/state`,
`mediaMtxBinary:mediamtx`, `bind:0.0.0.0:8554` inside the container. Publish only
`127.0.0.1:18554:8554` for a Windows-local consumer, or use isolated container
networking without published ports. Never publish the management API. Enroll
once in the same state volume, then run the `run --config /config.json` command.

## 5. Read each feed

Read username/password from `stateDirectory/local-credentials.json`. Replace
`PASSWORD` below with that generated password (not your tenant password):

```text
rtsp://ai:PASSWORD@127.0.0.1:18554/cam-01
rtsp://ai:PASSWORD@127.0.0.1:18554/cam-02
rtsp://ai:PASSWORD@127.0.0.1:18554/cam-03
rtsp://ai:PASSWORD@127.0.0.1:18554/cam-04
rtsp://ai:PASSWORD@127.0.0.1:18554/cam-05
```

VLC: **Media → Open Network Stream → paste the chosen URL → Play**. Use RTSP/TCP.
An AI application opens the chosen URL with its RTSP client. Multiple consumers
can read the same path. `127.0.0.1` works only on the helper's host; another PC
needs its own authorized helper or a separately secured distribution setup.

Helper does not record video. Recording is a separate consumer you start/stop.
Stopping a recorder does not stop helper feeds. Stopping the helper stops feeds
for every connected consumer. Local recording scripts using `/ai` must be
updated if you switch to camera-named paths.

## Authorization and failures

Each camera renews a five-minute signed lease every54–60seconds without reopening
healthy RTSP. Expired/withdrawn authorization removes only that camera's path.
A failed source reconnects independently. Identity rotation happens once for the
shared client. Network outages never extend authorization locally. If the local
management API cannot remove a path safely, the helper shuts down its media
server to fail closed; this exceptional failure interrupts all local feeds.

Logs omit tokens and source URLs. Check camera permission, connector readiness,
network reachability and decoded frames separately. A successful session alone
does not prove video. The management API is loopback-only and password protected.

## Upgrade and rollback

Stop0.1.0 first. Back up config and protected state, keep the previous helper.
Replace `reader.py` with0.2.0 (or use the versioned Linux installer). Existing
single-camera `agentId`/`cameraId` config still exposes `/ai`. A `cameras` list
switches to named paths; update consumers. Keep existing certificate and local
credentials. No Pi update or tenant migration is required.

Rollback: stop0.2.0, restore0.1.0 plus single-camera config, restart and use `/ai`.
0.1.0 does not understand camera lists. Never run both against the same state.

## Verification

```sh
python reader.py --version
python -m unittest discover -s tools/ai-reader
python tools/ai-reader/prove_multi_camera.py --admission /private/source.json --mediamtx /path/to/mediamtx
```

Run tests from repository root. The opt-in proof needs FFmpeg and a private JSON
with `readUrl`, `username`, `password` for an authorized RTSP source. It forwards
that source on two paths, decodes one while removing/recreating the other, and
asserts the media server does not restart. It does not claim five different
physical cameras or real Hub revocation/rotation coverage.
