# Queue Breaches Live API Fix

Generated: 2026-07-04T20:09:59.894Z

## Result

PASS. The live route `/web-api/analytics/queue-breaches?ruleIntent=queue_zone` returned HTTP 200, produced the expected aggregate payload shape, and did not return the previous no-handler 500.

## Source

- `services/analytics/src/domains/analytics-core/analytics-core.controller.ts` registers `analytics.queue_breaches`.
- `services/analytics/src/domains/analytics-core/analytics-core.controller.spec.ts` proves the handler delegates to analytics service.
- API Gateway contract tests prove the route command remains wired.

## Validation

Focused analytics/API Gateway tests passed, and the live API artifact captured payload keys: byCamera, byFloor, byRule, byZone, from, items, openTotal, to, total.
