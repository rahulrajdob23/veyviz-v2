# Synthetic RTSP Media Proof Overlay

Local and stage-safe media proof scaffold for publishing a generated test feed
into the live-video MediaMTX broker.

What it adds:

- `synthetic-rtsp-source` Deployment running ffmpeg.
- ffmpeg `lavfi` generated `testsrc2` video and sine-wave audio only.
- Internal publish URL: `rtsp://mediamtx:8554/media-proof/synthetic-testsrc`.
- No Kubernetes Service for the synthetic source.
- No public RTSP Ingress, Gateway, Route, NodePort, or LoadBalancer.
- No camera credentials, cloud project values, public hosts, DVR URLs, or real
  media assets.

Render and guardrail check:

```powershell
node tools/k8s/validate-media-proof-synthetic-rtsp.mjs
```

Manual render:

```powershell
kubectl kustomize deploy/k8s/overlays/media-proof/synthetic-rtsp
```

Apply only to a local or stage media proof namespace. The overlay assumes
MediaMTX remains reachable through the internal Kubernetes service name
`mediamtx` on TCP `8554`.
