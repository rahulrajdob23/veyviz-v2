# Mobile V1 Performance Status

Status: `BLOCKED`; no release-grade performance result exists.

Local client tests can prove deterministic bounds encoded in client functions. They cannot measure real endpoint latency, backend fanout, queue throughput, device startup, memory, CPU, battery, frame time, WebView render, network recovery, or media performance.

Required evidence is defined in `docs/mobile-v1/verification-lanes.md`: Galaxy F22 cold/warm start and resume, memory/CPU/battery/jank, poor-network recovery, and accessibility-related font/render stability; plus backend p50/p95/p99, error rate, response size, audit success, dependency saturation, and queue behavior at approved pilot volume.

Because the immutable backend has no Mobile BFF, there is no valid mobile load target. Historical threshold plans and legacy k6 references are not executable release evidence in this branch.
