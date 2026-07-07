# RPI Edge Current Path Proof - 2026-07-07

## Result

`RPI_EDGE_RCA_PENDING` is closed for the current live KGF stream sample.

The old failure mode was: connector publish sessions reached MediaMTX, but the connector used RTSP UDP while the Tailscale machine ingress exposed RTSP TCP only. MediaMTX therefore showed publish sessions with zero RTP packets.

Current live evidence shows the opposite: MediaMTX is configured TCP-only, the Tailnet RTSP port is reachable, camera paths are ready, and MediaMTX reports nonzero bytes received and sent.

## Evidence

- `mediamtx-config` renders `protocols: [tcp]`.
- `Test-NetConnection veyviz-tenants-machine-ingress.tail4507f4.ts.net -Port 8554` passed.
- MediaMTX logs show live publishing and TCP readers for tenant camera paths.
- MediaMTX API sample showed 5 ready KGF paths with nonzero `bytesReceived`; 3 of them also had nonzero `bytesSent` and active readers.
- Connector bundle Python tests passed: `34/34`.
- Connector source defaults missing `rtspTransport` to `tcp`, rejects UDP, and uses `gortsplib.ProtocolTCP`.

## Caveats

- Local Go test execution was blocked because `go` is not installed on this Windows runtime.
- This does not claim live Forensics AI processor activation. `cloud-processor` remains intentionally `0/0`.
- This does not reopen the paused watchlist/topology receiver work.

Canonical artifact: `artifacts/product-readiness/rpi-edge-current-path-proof-20260707.json`.
