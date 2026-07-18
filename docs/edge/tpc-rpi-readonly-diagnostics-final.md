# TPC RPI Five-Camera SD + HD_AI Runtime Proof

Generated: 2026-07-10

## Result

Status: **BLOCKED**

The RPI was already running the required five KGF cameras with both `sd` and
`hd_ai` source sessions. The proof therefore observed the live ten-session
workload instead of starting duplicate publishers.

## What Passed

- The connector service was active.
- Ten source workers were present.
- Every observed source and sink used RTSP over TCP, matching machine-ingress.
- All five cameras had tenant-qualified `sd` and `hd_ai` paths during the
  sample window.
- Available memory remained about 394-423 MiB and one-minute load remained
  about 1.27-2.27.
- The focused connector admission, session, publish-auth, and fanout tests
  passed: 44 tests.

## What Failed

The native media publisher could not keep all ten output sinks healthy.
Several sinks repeatedly changed to `running=false` with:

- `sink_queue_full`
- `write queue is full`

Packet counters for affected sinks stopped or reset after replacement. Source
workers remained alive, so this is not evidence that the cameras disappeared.
It is an output backpressure/reconnect defect between the edge publisher and
the Hub sink.

The Pi also ran at 73.6-74.7 C and reported `0xf0008`, which includes an
active soft thermal limit and historical power/thermal events. A successful
production proof must not run in that state.

## Human Meaning

The Pi can open the camera inputs, but some outbound Veyviz publishing lanes
fill faster than they can drain. The current native publisher stops that lane
when its queue or RTSP writer fills. Because the lane does not recover cleanly,
the Hub alternates between a working stream and no publisher.

UDP versus TCP is not the cause proved here. The local camera inputs and Hub
outputs are using TCP intentionally because the secure machine-ingress path
accepts RTSP TCP. The measured failure is queue backpressure and sink recovery.

## Required Rerun

1. Build and provision the connector self-healing sink fix through the approved
   connector release path.
2. Improve cooling/power headroom or reduce edge load until `get_throttled`
   shows no current throttle bit during the test.
3. Repeat the ten-sink sustained proof.
4. While all ten sinks remain healthy, prove browser `sd`, scoped
   service-client `hd_ai`, wrong-tenant denial, and GKE streaming pod load.

`simultaneousSdHdAiProof` and `edgePublisherContinuityProven` remain false.
