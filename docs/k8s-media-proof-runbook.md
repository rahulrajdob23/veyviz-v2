# Kubernetes Media Proof Runbook

This runbook proves the 2-day media candidate in a Kubernetes namespace. It is a
proof lane, not a production readiness declaration.

Run from repo root with a Bash-compatible shell. Use a disposable or explicitly
approved pilot namespace first. Do not run against a production tenant namespace
unless the change window, context, namespace, and rollback owner are already
approved.

Source rules:

- `docs/adr/ADR-005-connectivity-and-ingress-model.md`
- `docs/adr/ADR-003-runtime-config-controller-replacement.md`
- `docs/k8s-connectivity-and-ingress.md`
- `deploy/k8s/base/live-video/**`
- `deploy/k8s/base/runtime-config-controller/**`
- `deploy/k8s/base/runtime-config/**`

## Operator Setup

Set these variables before any gate:

```sh
export KUBE_CONTEXT="${KUBE_CONTEXT:-<context>}"
export NS="${NS:-veyviz-<env>-<cell-or-tier>}"
export DATE="${DATE:-$(date -u +%F)}"
export ARTIFACT_DIR="artifacts/media-proof/${DATE}"
export STREAM_PATH="${STREAM_PATH:-proof/synthetic}"
export TRANSCODED_PATH="${TRANSCODED_PATH:-agents/proof-agent/proof-camera/hd}"
mkdir -p "${ARTIFACT_DIR}"
kubectl --context "${KUBE_CONTEXT}" config current-context | tee "${ARTIFACT_DIR}/kube-context.txt"
printf 'namespace=%s\nstream_path=%s\ntranscoded_path=%s\n' \
  "${NS}" "${STREAM_PATH}" "${TRANSCODED_PATH}" | tee "${ARTIFACT_DIR}/run-vars.txt"
```

Expected output:

```text
<context>
namespace=<namespace>
stream_path=proof/synthetic
transcoded_path=agents/proof-agent/proof-camera/hd
```

Fail if `KUBE_CONTEXT` or `NS` points to the wrong cluster or namespace.

Expected local tools: `kubectl`, `curl`, `jq`, `node`, Playwright browsers for
Gate 3, and `docker` only when running the optional TURN relay client.

Capture baseline state:

```sh
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" get deploy,sts,svc,cm,networkpolicy,pods -o wide \
  | tee "${ARTIFACT_DIR}/baseline-inventory.txt"
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" get deploy,sts,svc,cm,networkpolicy -o yaml \
  > "${ARTIFACT_DIR}/baseline-objects.yaml"
```

## Gate 1: Synthetic RTSP Source

Goal: prove a synthetic source can publish an RTSP stream to MediaMTX through the
private media path.

Start or replace the publisher pod:

```sh
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" delete pod media-proof-synthetic-publisher --ignore-not-found
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" run media-proof-synthetic-publisher \
  --restart=Never \
  --image=jrottenberg/ffmpeg:7.1-ubuntu \
  --labels=app.kubernetes.io/name=media-proof-synthetic-publisher,veyviz.io/service-pack=live-video \
  --command -- ffmpeg -hide_banner -loglevel info -re \
  -f lavfi -i testsrc=size=1280x720:rate=15 \
  -an -c:v libx264 -preset ultrafast -tune zerolatency \
  -pix_fmt yuv420p -g 30 -f rtsp -rtsp_transport tcp \
  "rtsp://mediamtx:8554/${STREAM_PATH}"
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" wait pod/media-proof-synthetic-publisher \
  --for=condition=Ready --timeout=90s
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" logs pod/media-proof-synthetic-publisher --tail=80 \
  | tee "${ARTIFACT_DIR}/synthetic-publisher.log"
```

Expected output:

```text
pod/media-proof-synthetic-publisher condition met
...
Output #0, rtsp, to 'rtsp://mediamtx:8554/proof/synthetic'
...
```

Pass:

- publisher pod is `Ready`
- FFmpeg keeps running for at least 60 seconds
- logs show RTSP output opened without repeated connection refused, 401/403, or
  timeout errors

Fail:

- pod exits
- MediaMTX connection is refused
- auth or ticket enforcement rejects the source when this proof namespace is
  expected to allow the synthetic publisher
- no publisher logs are captured

Artifact: `synthetic-publisher.log`.

## Gate 2: MediaMTX Ready Path

Goal: prove MediaMTX is available and reports the synthetic path as ready.

```sh
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" wait deploy/mediamtx \
  --for=condition=Available --timeout=120s \
  | tee "${ARTIFACT_DIR}/mediamtx-wait.txt"
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" port-forward svc/mediamtx 9997:9997 \
  > "${ARTIFACT_DIR}/mediamtx-api-port-forward.log" 2>&1 &
MEDIA_MTX_API_PF_PID=$!
sleep 3
curl -fsS "http://127.0.0.1:9997/v3/paths/list" \
  | tee "${ARTIFACT_DIR}/mediamtx-paths.json"
jq -e --arg path "${STREAM_PATH}" \
  '.items[] | select(.name == $path and .ready == true)' \
  "${ARTIFACT_DIR}/mediamtx-paths.json" \
  | tee "${ARTIFACT_DIR}/mediamtx-synthetic-path.json"
```

Expected output:

```text
deployment.apps/mediamtx condition met
{
  "name": "proof/synthetic",
  "ready": true,
  ...
}
```

Pass:

- deployment is available
- MediaMTX API responds
- `STREAM_PATH` appears with `ready: true`

Fail:

- MediaMTX pod is unavailable
- API is unreachable
- path is absent or `ready` is not `true`

Artifact: `mediamtx-wait.txt`, `mediamtx-paths.json`,
`mediamtx-synthetic-path.json`, `mediamtx-api-port-forward.log`.

## Gate 3: WHEP/WebRTC Playback Or Documented Fallback

Goal: prove browser playback over WHEP/WebRTC, or record a bounded fallback when
WHEP is not yet exposed in the proof namespace.

Preferred direct MediaMTX WHEP proof:

```sh
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" port-forward svc/mediamtx 8889:8889 \
  > "${ARTIFACT_DIR}/mediamtx-whep-port-forward.log" 2>&1 &
MEDIA_MTX_WHEP_PF_PID=$!
sleep 3
# Include a short-lived Hub-issued read ticket in WHEP_URL, for example:
# WHEP_URL="https://127.0.0.1:8889/${STREAM_PATH}/whep?jwt=<SIGNED_READ_TICKET>"
export WHEP_URL="${WHEP_URL:-https://127.0.0.1:8889/${STREAM_PATH}/whep?jwt=<SIGNED_READ_TICKET>}"
node <<'NODE' | tee "${ARTIFACT_DIR}/whep-proof.json"
const { chromium } = require('@playwright/test');

const url = process.env.WHEP_URL;
if (!url || url.includes('<SIGNED_READ_TICKET>')) {
  throw new Error('Set WHEP_URL to the WHEP endpoint with a short-lived signed read ticket.');
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();
  try {
    const result = await page.evaluate(async ({ url }) => {
      const pc = new RTCPeerConnection({ iceServers: [] });
      const video = document.createElement('video');
      video.autoplay = true;
      video.muted = true;
      document.body.appendChild(video);
      pc.addTransceiver('video', { direction: 'recvonly' });
      pc.ontrack = (event) => {
        if (event.streams[0]) video.srcObject = event.streams[0];
      };
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await new Promise((resolve) => {
        if (pc.iceGatheringState === 'complete') return resolve();
        const timer = setTimeout(resolve, 5000);
        pc.addEventListener('icegatheringstatechange', () => {
          if (pc.iceGatheringState === 'complete') {
            clearTimeout(timer);
            resolve();
          }
        });
      });
      const headers = { accept: 'application/sdp', 'content-type': 'application/sdp' };
      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: pc.localDescription.sdp,
      });
      const answer = await response.text();
      if (!response.ok) {
        return { ok: false, status: response.status, body: answer.slice(0, 500) };
      }
      await pc.setRemoteDescription({ type: 'answer', sdp: answer });
      const deadline = Date.now() + 15000;
      while (Date.now() < deadline) {
        if (pc.connectionState === 'connected' || pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') break;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      await new Promise((resolve) => setTimeout(resolve, 5000));
      let framesDecoded = 0;
      let bytesReceived = 0;
      let selectedCandidatePairId = null;
      const stats = await pc.getStats();
      stats.forEach((report) => {
        if (report.type === 'transport') selectedCandidatePairId = report.selectedCandidatePairId || selectedCandidatePairId;
        if (report.type === 'inbound-rtp' && report.kind === 'video') {
          framesDecoded = report.framesDecoded || 0;
          bytesReceived = report.bytesReceived || 0;
        }
      });
      const connectionState = pc.connectionState;
      const iceConnectionState = pc.iceConnectionState;
      pc.close();
      return {
        ok: framesDecoded > 0 && bytesReceived > 0,
        connectionState,
        iceConnectionState,
        framesDecoded,
        bytesReceived,
        selectedCandidatePairId,
      };
    }, { url });
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.ok ? 0 : 1);
  } finally {
    await context.close();
    await browser.close();
  }
})().catch((error) => {
  console.error(JSON.stringify({ ok: false, error: error.message }, null, 2));
  process.exit(1);
});
NODE
```

Expected output:

```json
{
  "ok": true,
  "framesDecoded": 1,
  "bytesReceived": 1
}
```

Pass:

- WHEP POST succeeds
- WebRTC reaches `connected` or `completed`
- inbound video stats show `framesDecoded > 0` and `bytesReceived > 0`

Fail:

- WHEP endpoint is unreachable
- WHEP returns a non-2xx status
- browser peer connection does not connect
- no decoded frames are observed

Documented fallback when WHEP is not available:

```sh
{
  printf 'fallback=whep-unavailable\n'
  printf 'reason=<route-not-deployed|gateway-not-wired|browser-token-flow-not-ready>\n'
  printf 'rtsp_path=%s\n' "${STREAM_PATH}"
  printf 'claim=rtsp-media-path-only-no-browser-playback-claim\n'
} | tee "${ARTIFACT_DIR}/whep-fallback.txt"
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" port-forward svc/mediamtx 8554:8554 \
  > "${ARTIFACT_DIR}/mediamtx-rtsp-port-forward.log" 2>&1 &
MEDIA_MTX_RTSP_PF_PID=$!
sleep 3
ffprobe -v error -rtsp_transport tcp -show_streams "rtsp://127.0.0.1:8554/${STREAM_PATH}" \
  | tee "${ARTIFACT_DIR}/rtsp-fallback-ffprobe.txt"
```

Fallback is not a pass for browser playback. It only supports the narrower claim
that RTSP media is readable from the proof environment.

## Gate 4: Signaling Health

Goal: prove signaling service is deployed and healthy.

```sh
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" wait deploy/signaling \
  --for=condition=Available --timeout=120s \
  | tee "${ARTIFACT_DIR}/signaling-wait.txt"
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" port-forward svc/signaling 5000:5000 \
  > "${ARTIFACT_DIR}/signaling-port-forward.log" 2>&1 &
SIGNALING_PF_PID=$!
sleep 3
curl -i -fsS "http://127.0.0.1:5000/healthz" \
  | tee "${ARTIFACT_DIR}/signaling-health.txt"
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" logs deploy/signaling --since=10m \
  > "${ARTIFACT_DIR}/signaling.log"
```

Expected output:

```text
deployment.apps/signaling condition met
HTTP/1.1 200 OK
```

Pass:

- deployment is available
- `/healthz` returns HTTP 200
- recent logs contain no startup loop, auth config panic, MQTT connection storm,
  or TURN credential load error

Fail:

- deployment unavailable
- health endpoint is not HTTP 200
- logs show repeated runtime faults

Artifact: `signaling-wait.txt`, `signaling-health.txt`, `signaling.log`.

## Gate 5: TURN Relay Check If Available

Goal: prove TURN relay only when the overlay has exposed TURN and credentials are
available.

First capture state:

```sh
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" wait deploy/turn \
  --for=condition=Available --timeout=120s \
  | tee "${ARTIFACT_DIR}/turn-wait.txt"
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" get svc turn -o yaml \
  | tee "${ARTIFACT_DIR}/turn-service.yaml"
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" logs deploy/turn --since=10m \
  > "${ARTIFACT_DIR}/turn.log"
```

If `TURN_HOST`, `TURN_PORT`, `TURN_USER`, and `TURN_PASS` are available:

```sh
docker run --rm --entrypoint turnutils_uclient coturn/coturn:4.5.2 \
  -u "${TURN_USER}" -w "${TURN_PASS}" -p "${TURN_PORT:-3478}" "${TURN_HOST}" \
  | tee "${ARTIFACT_DIR}/turnutils-uclient.txt"
```

Expected output:

```text
total send dropped 0
total send received ...
```

Pass:

- TURN deployment is available
- service exposure matches overlay plan, not public HTTPS Gateway
- `turnutils_uclient` can allocate and relay packets with no material drops

Fail:

- TURN is declared available but deployment is unavailable
- credentials or listener fail
- relay allocation fails
- TURN is exposed through the public HTTPS Gateway

N/A:

- base scaffold or overlay does not expose TURN
- credentials are intentionally unavailable
- record `turn-relay-not-available.txt` with reason and do not claim TURN relay

```sh
printf 'turn_relay=not_available\nreason=<fill>\nclaim=no-turn-relay-claim\n' \
  | tee "${ARTIFACT_DIR}/turn-relay-not-available.txt"
```

## Gate 6: Live-Transcoder Input/Output Path

Goal: prove `live-transcoder` consumes its generated manifest, reads an input
RTSP path, and publishes an output path.

Verify runtime config mount and environment:

```sh
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" wait deploy/live-transcoder \
  --for=condition=Available --timeout=120s \
  | tee "${ARTIFACT_DIR}/live-transcoder-wait.txt"
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" exec deploy/live-transcoder -- sh -c \
  'printenv LIVE_TRANSCODER_CAMERAS_FILE MEDIA_MTX_RTSP_BASE LIVE_TRANSCODER_PUBLISH_RTSP_BASE LIVE_TRANSCODER_POLL_MS' \
  | tee "${ARTIFACT_DIR}/live-transcoder-env.txt"
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" exec deploy/live-transcoder -- sh -c \
  'test -r "$LIVE_TRANSCODER_CAMERAS_FILE" && sed -n "1,160p" "$LIVE_TRANSCODER_CAMERAS_FILE"' \
  | tee "${ARTIFACT_DIR}/live-transcoder-mounted-manifest.json"
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" logs deploy/live-transcoder --since=10m \
  | tee "${ARTIFACT_DIR}/live-transcoder.log"
# If Gate 2 port-forward was stopped, start it again before this curl.
curl -fsS "http://127.0.0.1:9997/v3/paths/list" \
  | tee "${ARTIFACT_DIR}/mediamtx-paths-after-transcoder.json"
jq -e --arg path "${TRANSCODED_PATH}" \
  '.items[] | select(.name == $path and .ready == true)' \
  "${ARTIFACT_DIR}/mediamtx-paths-after-transcoder.json" \
  | tee "${ARTIFACT_DIR}/mediamtx-transcoded-path.json"
```

Expected output:

```text
deployment.apps/live-transcoder condition met
/run/runtime-config/live-transcoder-cameras.json
rtsp://mediamtx:8554
rtsp://mediamtx:8554
1000
```

Expected MediaMTX output:

```json
{
  "name": "agents/proof-agent/proof-camera/hd",
  "ready": true
}
```

Pass:

- live-transcoder deployment is available
- manifest file exists at `/run/runtime-config/live-transcoder-cameras.json`
- manifest contains the proof camera mapping expected for this namespace
- logs show input source ready and output publish behavior without restart loops
- `TRANSCODED_PATH` is ready in MediaMTX

Fail:

- manifest mount missing
- manifest is scaffold-only `[]` when a real transcoder proof is required
- live-transcoder cannot read the input path
- no output path becomes ready

Artifact: `live-transcoder-env.txt`, `live-transcoder-mounted-manifest.json`,
`live-transcoder.log`, `mediamtx-transcoded-path.json`.

## Gate 7: Runtime-Config Generated Manifest Path

Goal: prove runtime-config controller generated content reaches consumers through
Kubernetes `ConfigMaps`, not Docker files or restarts.

```sh
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" get cm \
  runtime-config-request runtime-config-status \
  runtime-config-mqtt-acl runtime-config-processor-cameras runtime-config-live-transcoder-cameras \
  -o yaml | tee "${ARTIFACT_DIR}/runtime-config-configmaps.yaml"
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" get cm runtime-config-status \
  -o jsonpath='{.data.status\.json}' \
  | tee "${ARTIFACT_DIR}/runtime-config-status.json"
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" get cm runtime-config-live-transcoder-cameras \
  -o jsonpath='{.metadata.annotations.runtime\.veyviz\.com/config-hash}{"\n"}{.data.live-transcoder-cameras\.json}' \
  | tee "${ARTIFACT_DIR}/runtime-config-live-transcoder-cameras.txt"
jq -e '.conditions[] | select(.type == "Ready" and .status == "True")' \
  "${ARTIFACT_DIR}/runtime-config-status.json" \
  | tee "${ARTIFACT_DIR}/runtime-config-ready-condition.json"
jq -e '.targets.transcoder.state == "Applied"' \
  "${ARTIFACT_DIR}/runtime-config-status.json" \
  | tee "${ARTIFACT_DIR}/runtime-config-transcoder-applied.txt"
```

Expected output:

```json
{
  "type": "Ready",
  "status": "True",
  "reason": "AllTargetsApplied"
}
true
```

Pass:

- request/status/generated `ConfigMaps` exist
- status condition is `Ready=True`
- requested generation is observed and applied
- `targets.transcoder.state` is `Applied`
- generated `runtime-config-live-transcoder-cameras` has non-placeholder hash
  and content for the proof camera
- consumer mounts are full-directory mounts, not `subPath`

Fail:

- status remains scaffold `Ready=False` or `ScaffoldPending`
- generated manifest is empty `[]` when a real media proof is required
- controller uses Docker, host files, or restart APIs
- consumer mount uses `subPath`

Scaffold-only note: generation `0`, empty `[]`, and `ScaffoldPending` can only
claim that the base manifest path exists. It cannot claim runtime-config
controller enforcement.

## Gate 8: Restart/Reconnect Test

Goal: prove media path recovers after one controlled restart without changing
configuration.

Restart MediaMTX and republish if the synthetic publisher exits:

```sh
RESTART_STARTED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
date -u +%s > "${ARTIFACT_DIR}/restart-start-epoch.txt"
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" rollout restart deploy/mediamtx \
  | tee "${ARTIFACT_DIR}/mediamtx-rollout-restart.txt"
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" rollout status deploy/mediamtx --timeout=180s \
  | tee "${ARTIFACT_DIR}/mediamtx-rollout-status.txt"
if ! kubectl --context "${KUBE_CONTEXT}" -n "${NS}" get pod/media-proof-synthetic-publisher \
  -o jsonpath='{.status.phase}' | grep -q Running; then
  kubectl --context "${KUBE_CONTEXT}" -n "${NS}" delete pod media-proof-synthetic-publisher --ignore-not-found
  kubectl --context "${KUBE_CONTEXT}" -n "${NS}" run media-proof-synthetic-publisher \
    --restart=Never \
    --image=jrottenberg/ffmpeg:7.1-ubuntu \
    --labels=app.kubernetes.io/name=media-proof-synthetic-publisher,veyviz.io/service-pack=live-video \
    --command -- ffmpeg -hide_banner -loglevel info -re \
    -f lavfi -i testsrc=size=1280x720:rate=15 \
    -an -c:v libx264 -preset ultrafast -tune zerolatency \
    -pix_fmt yuv420p -g 30 -f rtsp -rtsp_transport tcp \
    "rtsp://mediamtx:8554/${STREAM_PATH}"
fi
for i in $(seq 1 24); do
  curl -fsS "http://127.0.0.1:9997/v3/paths/list" > "${ARTIFACT_DIR}/restart-paths-last.json" || true
  if jq -e --arg path "${STREAM_PATH}" '.items[] | select(.name == $path and .ready == true)' \
    "${ARTIFACT_DIR}/restart-paths-last.json" > "${ARTIFACT_DIR}/restart-ready-path.json"; then
    break
  fi
  sleep 5
done
date -u +%s > "${ARTIFACT_DIR}/restart-end-epoch.txt"
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" logs deploy/mediamtx --since-time="${RESTART_STARTED_AT}" \
  > "${ARTIFACT_DIR}/mediamtx-restart-window.log"
```

Expected output:

```text
deployment.apps/mediamtx restarted
deployment "mediamtx" successfully rolled out
```

Pass:

- MediaMTX rollout completes
- synthetic source republishes or stays connected by design
- `STREAM_PATH` returns to `ready: true` within 120 seconds
- WHEP or documented RTSP fallback is rerun after restart and produces evidence

Fail:

- rollout does not complete
- source cannot republish
- path does not become ready within 120 seconds
- playback proof is not rerun after restart

Artifact: `mediamtx-rollout-status.txt`, `restart-ready-path.json`,
`mediamtx-restart-window.log`.

## Gate 9: Private-First Network Posture

Goal: prove raw RTSP/MQTT stay private and TURN is separate from public HTTPS.

```sh
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" get svc mediamtx vernemq signaling turn -o wide \
  | tee "${ARTIFACT_DIR}/live-video-services.txt"
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" get networkpolicy \
  live-video-private-first-boundary live-video-egress-boundary -o yaml \
  | tee "${ARTIFACT_DIR}/live-video-network-policies.yaml"
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" get svc mediamtx \
  -o jsonpath='{.spec.type}{"\n"}{.metadata.annotations.connectivity\.veyviz\.com/raw-rtsp-public}{"\n"}' \
  | tee "${ARTIFACT_DIR}/mediamtx-private-posture.txt"
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" get svc vernemq \
  -o jsonpath='{.spec.type}{"\n"}{.metadata.annotations.connectivity\.veyviz\.com/raw-mqtt-public}{"\n"}' \
  | tee "${ARTIFACT_DIR}/vernemq-private-posture.txt"
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" get svc turn \
  -o jsonpath='{.metadata.annotations.connectivity\.veyviz\.com/public-https-control-plane}{"\n"}{.metadata.annotations.connectivity\.veyviz\.com/turn-surface}{"\n"}' \
  | tee "${ARTIFACT_DIR}/turn-private-posture.txt"
```

Expected output:

```text
ClusterIP
false
ClusterIP
false
false
separate-turn-edge
```

Pass:

- `mediamtx` raw RTSP service is not public by default
- `vernemq` raw MQTT service is not public by default
- public HTTPS surface is limited to browser/control-plane routes
- TURN is separate from public HTTPS Gateway
- NetworkPolicies are present for private-first ingress and bounded egress
- no Redis, database, raw RTSP, or raw MQTT public exposure appears in this
  namespace

Fail:

- MediaMTX RTSP or VerneMQ MQTT is exposed as a public LoadBalancer without an
  explicit exception
- TURN is routed through public HTTPS Gateway
- NetworkPolicies are absent from a namespace that claims private-first proof
- evidence shows Redis or databases exposed to tenant or connector networks

Artifact: `live-video-services.txt`, `live-video-network-policies.yaml`,
`mediamtx-private-posture.txt`, `vernemq-private-posture.txt`,
`turn-private-posture.txt`.

## Gate 10: Evidence Artifact Capture

Goal: produce a reviewable artifact bundle under
`artifacts/media-proof/<date>/`.

```sh
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" get pods -o wide \
  | tee "${ARTIFACT_DIR}/final-pods.txt"
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" describe deploy mediamtx signaling live-transcoder turn \
  > "${ARTIFACT_DIR}/workload-describe.txt"
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" logs deploy/mediamtx --since=30m \
  > "${ARTIFACT_DIR}/mediamtx.log"
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" logs deploy/live-transcoder --since=30m \
  > "${ARTIFACT_DIR}/live-transcoder-final.log"
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" logs deploy/signaling --since=30m \
  > "${ARTIFACT_DIR}/signaling-final.log"
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" get events --sort-by=.lastTimestamp \
  > "${ARTIFACT_DIR}/events.txt"
find "${ARTIFACT_DIR}" -maxdepth 1 -type f -print0 \
  | xargs -0 sha256sum \
  | tee "${ARTIFACT_DIR}/SHA256SUMS"
```

Create the verdict file:

```sh
cat > "${ARTIFACT_DIR}/summary.md" <<EOF
# Media Proof Summary

- Date: ${DATE}
- Context: ${KUBE_CONTEXT}
- Namespace: ${NS}
- Synthetic path: ${STREAM_PATH}
- Transcoded path: ${TRANSCODED_PATH}

| Gate | Verdict | Notes |
| --- | --- | --- |
| 1 synthetic RTSP source | <pass/fail> | <evidence> |
| 2 MediaMTX ready path | <pass/fail> | <evidence> |
| 3 WHEP/WebRTC or fallback | <pass/fail/fallback> | <evidence> |
| 4 signaling health | <pass/fail> | <evidence> |
| 5 TURN relay if available | <pass/fail/na> | <evidence> |
| 6 live-transcoder input/output | <pass/fail> | <evidence> |
| 7 runtime-config generated manifest | <pass/fail/scaffold-only> | <evidence> |
| 8 restart/reconnect | <pass/fail> | <evidence> |
| 9 private-first posture | <pass/fail> | <evidence> |
| 10 evidence capture | <pass/fail> | <evidence> |

## Claim

<exact bounded claim from this run>

## Gaps

<explicit gaps and blockers>
EOF
```

Pass:

- artifact directory exists at `artifacts/media-proof/<date>/`
- each gate has pass/fail/N/A verdict and evidence file references
- no Kubernetes `Secret` values, TURN password, stream token, JWT, private key,
  or customer credential is stored in artifacts
- `summary.md` states exact claim and gaps

Fail:

- missing artifact bundle
- gate verdicts are absent
- secrets or credentials are dumped
- summary overclaims production readiness

## What Can Be Claimed

Only claim what the gates prove:

- Synthetic RTSP publish to MediaMTX worked in the named context and namespace.
- MediaMTX reported the synthetic path ready.
- Browser WHEP/WebRTC playback worked only if Gate 3 passed with decoded frame
  evidence.
- If Gate 3 used fallback, only RTSP readability can be claimed.
- Signaling HTTP health worked only for the checked endpoint and time window.
- TURN relay worked only if Gate 5 passed with relay evidence.
- live-transcoder input/output worked only if Gates 6 and 7 passed with a real
  proof manifest and MediaMTX output path.
- runtime-config controller enforcement worked only if status showed
  `Ready=True` and target `Applied`.
- Private-first posture matched the checked services, annotations, and
  NetworkPolicies in the namespace.
- Restart/reconnect recovered within the measured threshold only for the tested
  workload and path.

## What Cannot Be Claimed

Do not claim:

- broad production readiness
- customer DVR or camera reachability
- scale, latency, multi-tenant isolation, HA, or SLO readiness
- all browser auth, stream-token, or ticket flows unless separately tested
- TURN relay when Gate 5 is N/A
- runtime-config enforcement when the status is scaffold-only or pending
- public DNS, Gateway, WAF, certificate lifecycle, GKE Workload Identity, or
  Secret Manager readiness unless separately verified
- absence of all security issues
- direct cloud-to-DVR pull support
- public raw RTSP or public raw MQTT support

## Cleanup

Stop local port-forwards and remove the synthetic publisher:

```sh
kill "${MEDIA_MTX_API_PF_PID:-}" "${MEDIA_MTX_WHEP_PF_PID:-}" "${MEDIA_MTX_RTSP_PF_PID:-}" "${SIGNALING_PF_PID:-}" 2>/dev/null || true
kubectl --context "${KUBE_CONTEXT}" -n "${NS}" delete pod media-proof-synthetic-publisher --ignore-not-found
```

Do not delete or mutate shared runtime-config `ConfigMaps` in a shared or
production namespace unless rollback owner approved that cleanup.
