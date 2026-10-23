---
name: veyviz-stream-connector
description: Build, package, integrate, diagnose, or validate Veyviz Windows, Linux, or Raspberry Pi connectors and SD or HD_AI live streams. Use for enrollment, MQTT, RTSP, MediaMTX, stream control, live camera state, connector packages, or edge load and continuity work.
---

## Required execution location

Server builds, unit/contract checks and server product acceptance run in Cloud Build and against veyviz-staging. The laptop is only cloud-command control and the connected-phone host. Do not create, run, restore or expand a Windows product-test harness or service stack, local owner/database recovery, or compiler/dependency bridge. Generic test requirements in skills do not authorize local execution. Historical local evidence proves only its original scope and is never an instruction to resume local testing.


# Veyviz Stream Connector

Treat the Product and connector as independently implemented clients of one contract.

## Contract

- Product owns enrollment, active certificate checks, policy, scoped commands, tenant/camera identity, and user-facing state.
- Connector owns local camera access, retries, telemetry, publisher lifecycle, and safe package upgrades.
- External AI receives only `hd_ai`; browser Live uses the browser-safe variant such as `sd`.
- Neither side imports, depends on, or assumes the other's implementation details.

## Startup Rules

- Give a stream one 15-second overall startup deadline.
- Cap one network attempt at 3 seconds and retry only inside the overall deadline.
- Count authentication and negotiation against the same deadline.
- Declare success only after a usable first video frame.
- After expiry, mark unavailable with a classified reason and begin controlled reconnect.

## Diagnose In Order

1. Enrollment package, certificate SAN, certificate activity, tenant/device/agent/camera bindings.
2. Connector process, config source, codec, MQTT identity, heartbeat and live-state acknowledgement.
3. Publish-ticket result, RTSP path, MediaMTX publisher/reader state, and variant policy.
4. Product dashboard/UI readback for the same canonical tenant and camera.
5. CPU, memory, disk, network, temperature, throttling, reconnect count, and duplicate publishers under required load.

## Required Proof

Classify failures as `auth_failed`, `ticket_failed`, `publisher_absent`, `stream_source_offline`, `media_server_unavailable`, `camera_source_down`, or `resource_pressure`. Prove wrong tenant/camera denial and one clean stop/reconnect path. Never call MQTT connected, an RTSP ticket, or a MediaMTX path alone a successful stream.
