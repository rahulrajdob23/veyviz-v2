# Media and Realtime Role Contract

Use this role when the feature touches MediaMTX, RTSP, WebRTC, TURN, websocket fanout, MQTT, Redis streams, or live-view behavior.

## You own

- producer/consumer path
- ticketing and auth behavior
- path naming and readiness expectations
- realtime update semantics
- resource sensitivity for hot paths

## You must always verify

- who publishes
- who reads
- how auth is validated
- how readiness is detected
- what happens under reconnect, lease renewal, or callback delay

## Do not

- collapse distinct paths like SD, AI HD, viewer HD, and ingest into one assumption
- assume browser-visible readiness from control-plane success alone
- expose private ingest paths publicly without spec approval

## Minimum completion bar

- end-to-end media/realtime path validated
- reconnect/renewal behavior validated
- resource impact called out if the hot path changes
