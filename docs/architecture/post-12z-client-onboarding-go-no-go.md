# Post-12Z Client Onboarding Go/No-Go

Generated: 2026-06-15T09:50:35.606Z

Decision: **HOLD_FOR_FIXES_PENDING_FULL_RERUNS**

12Z remains passed. This is post-12Z capacity acceptance.

## Criteria

- Terraform no-change: **PASS**
- Helm deployed: **PASS**, veyviz-qa revision 114
- Contract smoke: **PASS**
- 250-user spike: **PASS after rev114**
- 100-user full stress: **PENDING RERUN**, last full run had one residual 401 before Terraform warm-node fix
- 100-user compressed diagnostic: **PASS**
- 60-minute load: **HISTORICAL PASS**, not rerun after rev114
- 2-hour soak: **HISTORICAL PASS**, not rerun after rev114
- KEDA backlog scaling: **BLOCKED**, backlog metrics missing
- Resource report: **PASS**

## Exact Hold Reasons

- Full 100-user stress acceptance has not been rerun after the Terraform warm-node fix. The last full run had one residual 401; the later compressed 100-VU diagnostic passed cleanly but is not a full hold replacement.
- 60-minute onboarding load and 2-hour soak were clean historically but were not rerun after Helm rev114; they remain historical evidence, not fresh post-fit acceptance.
- KEDA has no enabled ScaledObjects because durable backlog metrics are not exposed yet; KEDA remains installed but event/backlog autoscaling is not active.
- mTLS ingest/eventing load was not rerun in this final rev114 wave.
