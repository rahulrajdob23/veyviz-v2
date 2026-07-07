# Post-12Z Executive Load Capacity Report

Generated: 2026-06-15T09:50:35.606Z

Decision: **HOLD_FOR_FIXES_PENDING_FULL_RERUNS**

## Result In Plain English

The architecture gate remains passed. The old Terraform drift is gone. The old 401/429 load failure is fixed in the current contract smoke. The severe 250-user burst transport failure is fixed after Helm rev114.

The onboarding decision is still HOLD because the full 100-user hold, 60-minute load, and 2-hour soak have not been rerun after the final Helm/Terraform fit.

## What Changed

- Helm veyviz-qa is now revision 114.
- HPA remains enabled.
- Web HPA is now min 3 / max 10.
- Topology-service HPA is now min 3 / max 8.
- Web CPU request is reduced to 300m so burst replicas fit with less scheduling pressure.
- Topology-service CPU request is reduced to 200m so burst replicas fit with less scheduling pressure.
- Terraform keeps the app-n2-a node pool at min 2 so the second n2 node is warm before bursts.
- MongoDB probes are relaxed to 15s timeout and 6 failures, with 350m CPU / 768Mi request and 1 CPU / 2Gi limit.
- Terraform plan is no-change.

## Capacity Decision

| Profile                                            | Configured Load                            | Max VUs | Avg RPS | Requests | p95 ms | p99 ms | 401 | 429 | 0/timeouts | 5xx | Decision                               |
| -------------------------------------------------- | ------------------------------------------ | ------: | ------: | -------: | -----: | -----: | --: | --: | ---------: | --: | -------------------------------------- |
| Authenticated contract smoke                       | 1 VU / 1 iteration                         |       1 |    9.11 |       44 |    141 |    416 |   0 |   0 |          0 |   0 | PASS                                   |
| Historical 60-minute onboarding load               | 60 minutes / authenticated browser/API mix |      50 |   25.66 |    92387 |   2217 |    n/a |   0 |   0 |          0 |   0 | HISTORICAL_PASS_NOT_RERUN_AFTER_REV114 |
| 100-user stress full post-fit                      | ramp to 100 VUs / 15m hold                 |     100 |   79.24 |   109552 |    874 |   1375 |   1 |   0 |          0 |   0 | HOLD_FOR_FIXES                         |
| 100-user compressed diagnostic after warm-node fix | ramp to 100 VUs / compressed 3m diagnostic |     100 |   69.41 |    12694 |    832 |   1621 |   0 |   0 |          0 |   0 | PASS                                   |
| 250-user spike before fit                          | 50 baseline -> 250 burst -> 50             |     250 |   73.28 |    70522 |   4156 |  11284 |   0 |   0 |         33 |   0 | FAILED_BEFORE_HELM_FIT                 |
| 250-user spike after fit                           | 50 baseline -> 250 burst -> 50             |     250 |   65.24 |    62775 |   4966 |   5688 |   0 |   0 |          0 |   0 | PASS                                   |
| Historical 2-hour soak                             | 2 hours / authenticated browser/API mix    |      50 |   25.91 |   186539 |   2192 |    n/a |   0 |   0 |          0 |   0 | HISTORICAL_PASS_NOT_RERUN_AFTER_REV114 |

## GO/HOLD

**HOLD_FOR_FIXES** until:

- Full 100-user stress acceptance has not been rerun after the Terraform warm-node fix. The last full run had one residual 401; the later compressed 100-VU diagnostic passed cleanly but is not a full hold replacement.
- 60-minute onboarding load and 2-hour soak were clean historically but were not rerun after Helm rev114; they remain historical evidence, not fresh post-fit acceptance.
- KEDA has no enabled ScaledObjects because durable backlog metrics are not exposed yet; KEDA remains installed but event/backlog autoscaling is not active.
- mTLS ingest/eventing load was not rerun in this final rev114 wave.

## Business Meaning

- 50-user and 2-hour historical runs were functionally clean but slightly over the old strict p95 target.
- 250-user burst is now technically clean after the Helm fit, but latency is high: p95 4,966 ms and p99 5,688 ms.
- Premium-independent is the right profile for burst-heavy tenants or strict latency contracts.
- Premium-shared can be used for first-client expected load only after a clean post-fit full 100-user hold and refreshed 60m/2h run.

## Rollback

```powershell
helm rollback veyviz-qa 113 -n veyviz-qa --wait --timeout 10m
kubectl -n veyviz-qa rollout status deployment/web --timeout=300s
kubectl -n veyviz-qa rollout status deployment/topology-service --timeout=300s
```
