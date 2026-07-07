# Live Video Base Scaffold

Placeholder CapabilityPack and ServicePack resources for the live-video media
plane.

Scope:

- `signaling`: browser and agent WebRTC signaling over the control-plane route.
- `mqtt-bridge`: browser websocket bridge for SD frames and live state.
- `vernemq`: private MQTT broker placeholder with generated ACL config.
- `mediamtx`: private RTSP/WHEP broker placeholder.
- `turn`: TURN placeholder that is separate from normal public HTTPS ingress.
- `live-transcoder`: RTSP path transcoder with generated runtime manifest.
- `cloud-processor`: optional SD processor placeholder with generated runtime
  manifest.

Private-first rules:

- Public HTTPS is only the browser/control-plane surface. It may proxy signaling
  and browser websocket APIs through the normal gateway layer.
- Machine and media paths are private by default through `private-machine-media`
  connectivity. Shared-tier tenants must not route customer LANs into the shared
  VPC.
- Raw RTSP publish is not public by default.
- Raw MQTT is not public by default.
- Redis, databases, and internal service ports are never public surfaces.
- TURN is an edge media service with its own UDP/TCP listener planning. It is
  not part of the public HTTPS Gateway.
- Egress is explicitly bounded at scaffold level. The base allows only DNS,
  named internal live-video/control-plane dependencies, and a placeholder
  Secret Manager/WIF egress-gateway surface. Production overlays must replace
  or extend those named surfaces deliberately; this is not a broad internet
  egress policy.
- No Tailscale keys, VPN routes, public IPs, hostnames, or real secret values
  belong in this base.

Runtime config posture:

- `runtime-config-controller` is the future source for VerneMQ ACL data,
  `live-transcoder` camera manifests, and optional `cloud-processor` camera
  manifests.
- VerneMQ mounts `runtime-config-mqtt-acl` as a full ConfigMap directory.
- `live-transcoder` mounts `runtime-config-live-transcoder-cameras` and is
  expected to hot-read or poll it.
- `cloud-processor` mounts `runtime-config-processor-cameras`; future overlays
  may roll it when the generated manifest hash changes.
- MediaMTX static config remains manifest-owned in phase 1. The controller does
  not rewrite `mediamtx.yml`.

Live-transcoder proof check:

```powershell
node tools/k8s/media-proof/check-live-transcoder.mjs
```

This checks that `runtime-config-live-transcoder-cameras` exists, that
`live-transcoder` consumes it as a full read-only ConfigMap directory, that
`LIVE_TRANSCODER_SOURCE_PATH_TEMPLATE` and
`LIVE_TRANSCODER_TARGET_PATH_TEMPLATE` use the expected source/target path
names, and that the ServicePack placeholder keeps live-transcoder internal with
no public raw RTSP or MQTT exposure.

This scaffold intentionally avoids production Gateway API, VPN, Tailscale, TURN
static address, RTSP public endpoint, MQTT public endpoint, certificate
lifecycle, and live secret implementation.
