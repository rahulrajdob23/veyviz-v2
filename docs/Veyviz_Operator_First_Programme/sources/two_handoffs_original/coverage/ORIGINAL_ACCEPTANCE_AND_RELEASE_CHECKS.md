# Original acceptance and release checks

Exact source text, including associated headings, code/examples and trade-offs within DATA acceptance sections. Keep these in addition to the operationalized verification cases. No runtime check has been run.

[EDGE-T26-R02]
Exact base retry | One source event, one alert, one message decision.

[EDGE-T26-R03]
Changed base retry | Conflict and quarantine; no mutation.

[EDGE-T26-R04]
Review arrives late | Attaches to correct base event and displays separately.

[EDGE-T26-R05]
Review arrives early | Bounded pending/retry; never attaches to guessed alert.

[EDGE-T26-R06]
Wrong customer/camera review | Denied and recorded safely.

[EDGE-T26-R07]
VLM timeout | Base safety alert remains; UI says review unavailable.

[EDGE-T26-R08]
Evidence upload before final alert failure | No leak; retry/cleanup controlled.

[EDGE-T26-R09]
One camera missing | Analytics/report says incomplete, never zero.

[EDGE-T26-R10]
Report fact mismatch | Writer summary hidden; report says source mismatch.

[EDGE-T26-R11]
Config apply rejected | Old working setup continues; customer sees drift.

[EDGE-T26-R12]
Outbox restart | Same immutable event later accepted once.

[EDGE-T26-R13]
Cross-customer read | Denied for alert, evidence, report, and review.

[DATA-L0115]
### Acceptance checks

[DATA-L0117]
- Feed `in=3`, `out=1` into a configured mall boundary with prior totals `1242/1014`.

[DATA-L0118]
- The new response must contain `entry_crossings=3`, `exit_crossings=1`, and `mall_occupancy_estimate=230`; none of those values may appear under the same field.

[DATA-L0119]
- A direct Food Court reading of `87` must return `area_people_count=87`, scope label `Food Court`, and calculation `direct_reading`.

[DATA-L0120]
- Contract tests must reject a response without `metric`, `unit`, `calculation`, `scope`, and `observedAt`.

[DATA-L0122]
**Owner:** Analytics service and API Gateway analytics route owners. **Dependencies:** topology configuration must declare which boundaries form a complete exterior set.

[DATA-L0124]
---

[DATA-L0169]
### Acceptance checks

[DATA-L0171]
- With a tenant timezone of `Asia/Kolkata`, a business-day rollover changes daily totals but leaves direct area count and mall balance unchanged.

[DATA-L0172]
- The same test in a second timezone proves tenants do not reset together accidentally.

[DATA-L0173]
- The UI displays `Updated` and an `unknown/stale` state rather than zero when a direct camera has not sent a reading.

[DATA-L0174]
- The total, peak, trend, and report for one business date use the identical start/end range.

[DATA-L0176]
**Owner:** Analytics. **Dependencies:** tenancy/topology must supply an authoritative timezone; reporting must consume the same business-date definition.

[DATA-L0178]
---

[DATA-L0225]
### Acceptance checks

[DATA-L0227]
- Send 1,000 deltas inside a five-second window, including duplicate delivery of 50 source event IDs. The durable ledger must contain 950 accepted unique events and the hourly rollup must equal their exact sums.

[DATA-L0228]
- Retry the entire batch; totals must not change.

[DATA-L0229]
- Compare real-time totals, hourly rollup, report totals, and export totals: all must agree for the cutover period.

[DATA-L0231]
**Owner:** Analytics. **Dependencies:** device/ingest contract must always provide a stable source event ID or an explicitly documented idempotency key.

[DATA-L0233]
---

[DATA-L0291]
### Acceptance checks

[DATA-L0293]
- An unconfigured mall has `mall_occupancy_estimate: unknown`, not a sum of corridor/store crossings.

[DATA-L0294]
- A configured complete mall boundary gives balance 230 for totals 1,245/1,015.

[DATA-L0295]
- Two overlapping direct area cameras may appear as two named values but must not appear in a whole-mall total without an explicit coverage configuration.

[DATA-L0296]
- Every screen and report can show the metric name, method, scope, unit, quality state, and update time.

[DATA-L0298]
**Owner:** Analytics contract owner, API Gateway, web/mobile analytics consumers, Reports.

[DATA-L0300]
---

[DATA-L0345]
### Acceptance checks

[DATA-L0347]
- A report for a tenant with no eligible data reads `Not available`, never `0` and never `100%`.

[DATA-L0348]
- A report with Analytics-provided area count 87 and exact crossings 1,245/1,015 displays their distinct metric labels and methods.

[DATA-L0349]
- A tenant-negative test proves Reports cannot obtain another tenant’s snapshot.

[DATA-L0350]
- A report run records source contract versions and timestamps so a later audit can reproduce its inputs.

[DATA-L0352]
**Owner:** Reports service owner, with Analytics, Alerts, Recordings, and Topology owners supplying read contracts.

[DATA-L0354]
---

[DATA-L0402]
### Acceptance checks

[DATA-L0404]
- CI compares all service database modules to the canonical registry and fails on additions, omissions, provider mismatch, or database-name mismatch.

[DATA-L0405]
- A deployment manifest test proves each service receives only its own credential reference.

[DATA-L0406]
- A tenant purge dry-run produces one complete participant list from the same registry and records an outcome per participant.

[DATA-L0408]
**Owner:** Platform architecture / data governance, with every persistent-service owner accountable for their row.

[DATA-L0410]
---

[DATA-L0464]
### Acceptance checks

[DATA-L0466]
- A dwell rule accepts 300 seconds and displays `5 minutes`.

[DATA-L0467]
- A camera availability rule accepts only 0–100 percent.

[DATA-L0468]
- A direct/seed write with a string, inverted bands, unknown unit, or invalid value is rejected by the domain service.

[DATA-L0469]
- The alert evaluator, settings UI, API, seed jobs, and audit payload all use the same contract version.

[DATA-L0471]
**Owner:** Alerts and topology/rule configuration owners. **Dependencies:** all seed and internal-write code paths must be enumerated before cutover.

[DATA-L0473]
---

[DATA-L0516]
### Acceptance checks

[DATA-L0518]
- Restart the analytics service mid-burst. Exact accepted crossing totals before/after restart remain equal to the source-event ledger.

[DATA-L0519]
- Run two consumer replicas in a controlled partitioning test; each source event is accepted exactly once.

[DATA-L0520]
- Load test the agreed enterprise camera/event profile and publish p95 ingest delay, database write time, tenant fairness, and dashboard freshness.

[DATA-L0521]
- A single tenant surge must not delay another tenant’s measurement updates beyond the agreed SLO.

[DATA-L0523]
**Owner:** Analytics platform. **Dependencies:** capacity targets must be agreed before implementation; no hard-coded “small estate” assumptions remain in the critical path.

[DATA-L0525]
---

[DATA-L0586]
### Trade-off and acceptance checks

[DATA-L0588]
| Choice | Benefit | Cost / guardrail |

[DATA-L0589]
| --- | --- | --- |

[DATA-L0590]
| Lightweight LLM + typed fact tool | Low latency/cost; consistent summaries | Cannot perform unconstrained database reasoning; deterministic code owns calculations |

[DATA-L0591]
| Larger model over raw data | More flexible wording | Still cannot repair ambiguous data; higher cost and higher hallucination/privacy risk |

[DATA-L0592]
| No LLM for numeric answers | Maximum correctness | Less conversational; use templates for common questions |

[DATA-L0594]
- A test suite asks 100 variants of “people in mall,” “Food Court count,” “today’s entries,” and “dwell threshold.” Every numeric answer matches the typed fact view exactly.

[DATA-L0595]
- Cross-tenant and unauthorized-scope prompts return no facts.

[DATA-L0596]
- A stale direct reading yields “not available/freshness issue,” never a confident count.

[DATA-L0597]
- Evaluation tracks factual accuracy, unsupported-number rate, p95 answer latency, cost per answer, and abstention correctness—not only answer fluency.

[DATA-L0599]
**Owner:** AI/retrieval platform, consuming owner-approved Analytics/Alerts/Reports fact contracts. **Non-negotiable:** an LLM is never the source of truth for a metric.

[DATA-L0601]
---

[DATA-L0634]
## Release gates

[DATA-L0636]
A change must not be considered ready until all of these are true:

[DATA-L0638]
- Metric contract tests prove unit, scope, calculation method, timezone, and quality state for every returned measurement.

[DATA-L0639]
- Event idempotency and restart tests prove exact crossing totals survive retry, restart, and replica failover.

[DATA-L0640]
- Day-boundary tests prove live counts do not become zero merely because the reporting day changes.

[DATA-L0641]
- Report test proves missing inputs render unavailable, never false zero/100%.

[DATA-L0642]
- Database registry CI proves every persistent service has one declared authority that matches runtime configuration.

[DATA-L0643]
- Tenant-negative tests prove no fact, report snapshot, or retrieval answer crosses authorization boundaries.

[DATA-L0644]
- Load tests meet the agreed tenant-fairness and freshness SLOs at the intended camera/event volume.

[DATA-L0645]
- Lightweight-LLM evaluation proves every number comes from a cited typed fact, or the answer abstains.
