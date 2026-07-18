# TPC RPI And Streaming Runtime Read-Only Proof

Status: `PARTIAL_READ_ONLY_PROOF`

Timestamp: 2026-07-09 IST

## Scope

This proof is read-only. No RPI service was restarted. No Kubernetes object was mutated. No Helm release was changed.

## RPI Baseline

Host: `pi-client`

- Kernel: Linux `6.12.62+rpt-rpi-v8`
- Uptime: `3 days, 11:04`
- Load average: `1.32, 1.41, 1.46`
- CPU snapshot: about `63.9%` idle during sample
- Memory: `905 MiB` total, `387 MiB` available
- Swap: `175 MiB` used
- Disk `/`: `54%` used
- Temperature: `73.6C`
- Throttle flags: `0xf0008`

## RPI Interpretation

The RPI is not idle, but it was not saturated during this single read-only sample. The important risk is thermal/power history: `0xf0008` means throttling, undervoltage, or related throttling flags have occurred. For five cameras with both `sd` and `hd_ai`, this is a real production risk unless the connector has adequate cooling and power headroom.

Top CPU processes during the sample:

- `mediamtx`
- `tailscaled`
- `veyviz-media-publisher`
- connector `python /opt/veyviz-connector/main.py run`

Observed listening paths:

- local MediaMTX on `127.0.0.1:8554`
- local media publisher API on `127.0.0.1:8765`
- SSH on port `22`

## GKE Streaming Runtime

Read-only checks showed:

- Helm release: `vevyiz-tenants`
- Namespace: `vevyiz-tenants`
- Helm revision: `212`
- Helm status: `deployed`
- Helm updated: `2026-07-09 11:45:06 +0530`

Streaming-related deployment state:

- `mediamtx`: `1/1`
- `live-transcoder`: `1/1`
- `mqtt-bridge`: `1/1`
- `signaling`: `1/1`
- `turn`: `1/1`
- `runtime-config-controller`: `1/1`
- `topology-service`: `3/3`
- `cloud-processor`: `0/0`

`cloud-processor` is not running. It is intentionally scaled to zero in the current deployed state. Any claim that live AI processing is currently proven through `cloud-processor` would be false.

Container resource sample:

- `mediamtx`: `13m CPU`, `15Mi`
- `live-transcoder`: `3m CPU`, `21Mi`
- `mqtt-bridge`: `4m CPU`, `45Mi`
- `runtime-config-controller`: `5m CPU`, `66Mi`
- `signaling`: `1m CPU`, `41Mi`
- `turn`: `1m CPU`, `22Mi`
- topology pods ranged from `2m` to `134m CPU`

## Choke Points

- RPI thermal/power headroom is the first risk for five-camera simultaneous `sd + hd_ai`.
- `cloud-processor` is disabled in deployed runtime.
- `reports-service` and `topology-service` were the hottest HPA signals in the Helm status output; they need watching during wider UAT/load proof.
- Runtime-config owner split is source-ready in TPC but not deployed yet in revision `212`.

## Remaining Proof Needed

- Nontruncated RPI service/process inventory.
- Five-camera `sd + hd_ai` sustained load run.
- Per-camera publisher presence and disconnect classification.
- Product service-client `hd_ai` read proof.
- Browser Live tab `sd` read proof.
- Post-deploy proof after TPC final branch is rolled out through Cloud Build/Terraform/Helm.
