# Actual Astra MEDIUM: A02 native LPR continuation

Actual Gateway /analytics/lnpr-stats routes through LprAuthorityRoutingService to nativeLpr.lnprStats. The harness instead admitted legacy AnalyticsService.analytics.lnprStats and omitted the native LPR owner. Fix that test composition; keep candidate source unchanged.

Start native LPR through existing W06 helpers, prepare both browsers, validate retained genuine-session lifetime, then apply the same approved 42-site read scope and make one authenticated request to the previously failing Gateway endpoint. Require HTTP 200 and valid response shape before remaining main/cold. Retain that request as focused readiness evidence; do not replay the successful legacy queries.

One additional apply/restore cycle of identical approved principals/resources/permission scope introduces no approval difference. Capture native restoration receipts; C04/V05 custody waits for this final cleanup. An expired checkpoint ends this continuation: no tenth sign-in, invented refresh entitlement or TTL extension.
