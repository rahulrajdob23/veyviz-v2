# TPC Stream Proof Final

## Current result

`BLOCKED` for sustained five-camera dual-variant acceptance. Product routing is fixed.

- Helm revision 341 gives Signaling the externally reachable machine-ingress RTSP base.
- All five KGF cameras published both `sd` and `hd_ai`; MediaMTX reported 10 ready paths.
- GKE MediaMTX, live-transcoder, Signaling, and machine-ingress resource use stayed low.
- The final 120-second Pi run ended with all 10 publishers running and only one retry, but dropped 47,015 packets.
- The Pi was about 73.1 C and retained thermal-throttling history `0xf0008`.

This means the Product URL/auth/routing defect is closed. The remaining blocker is sustained edge transport capacity, cooling, and likely Wi-Fi/backpressure behavior. A browser/service-client reader matrix would be misleading until edge packet loss is removed.

## Result

Product stream proof is not production-closed.

The final integration contains the deployed Signaling URL repair and the reproducible connector backpressure repair. The five-camera, ten-publisher load proof was run. It failed continuity acceptance because packet loss remained high.

## Human Meaning

The Product correctly issues a reachable publish URL and accepts all ten camera/variant paths. The Pi cannot yet sustain those ten publishers without unacceptable packet loss. GO still needs edge capacity remediation followed by simultaneous authenticated readers.

## Evidence Already In Final Integration

- `artifacts/product-proof/service-client-hd-ai-stream-proof.BLOCKED.json`
- `artifacts/product-proof/live-tab-sd-stream-proof.BLOCKED.json`
- `artifacts/product-proof/simultaneous-sd-hdai-stream-proof.BLOCKED.json`
- `docs/product-readiness/live-stream-publisher-continuity-proof.md`

## Required Before GO

- Keep the Helm revision 341 Signaling routing repair.
- Add adequate Pi cooling and wired Ethernet, then repeat the ten-path run.
- If loss remains, replace ten independent edge sinks with decode-once/fanout architecture.
- Prove service-client can request/read `hd_ai`.
- Prove browser Live tab uses `sd` for scoped users.
- Prove wrong tenant/camera denial.
- Prove simultaneous `sd + hd_ai` for the same five-camera matrix.
- Record publisher presence, auth result, read result, disconnects, and root-cause classification.

## Status

`BLOCKED`: Product routing passed; edge ten-path continuity failed.

# Independent Stream-Start Contract

Product playback independently enforces a 15-second end-to-end startup deadline. Credential and
token acquisition, WHEP lookup, ICE negotiation, and WHEP POST retries all consume that same
deadline. Each network connection attempt is capped at three seconds and retries occur only while
time remains. ICE connectivity alone is not success: the player reports availability only after a
usable decoded video frame is observed. Deadline expiry marks the stream unavailable, closes the
peer, and leaves subsequent demand/reconnect handling on the Product's controlled retry path. This
contract does not call or depend on Connector implementation details.
