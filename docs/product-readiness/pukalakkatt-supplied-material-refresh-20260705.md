# Pukalakkatt Supplied Material Refresh

Generated: 2026-07-05T12:46:00Z

Final status: `PASSED`

This refresh uses the latest operator-supplied Pukalakkatt service-client and
Redis publisher inputs without storing raw secret values in the repo.

## Service Client

- Tenant: `pukalakkatt-builders`
- Service client: `pukalakkattil-test`
- Bundle observed:
  `C:/Users/rahul/Downloads/pukalakkattil-test-bootstrap-bundle-20260705-064832.json`
- Certificate refresh:
  `artifacts/product-readiness/service-client-puk-certificate-refresh-20260705.json`
- Live topology refresh:
  `artifacts/product-readiness/service-client-puk-topology-refresh-20260705.json`
- Wrong-tenant denial refresh:
  `artifacts/product-readiness/service-client-puk-wrong-tenant-refresh-20260705.json`

Fresh results:

- Certificate has Pukalakkatt SAN: `true`
- Certificate has KGF SAN: `false`
- Topology snapshot over mTLS: HTTP `200`
- Canonical camera: `pukalakkatt-builders-edappally-cam-01`
- Zone: `Entrance`
- KGF-style LPR ingest attempt with Pukalakkatt cert: HTTP `403`

## Redis Publisher

- Publisher ID: `pukalakkat-test`
- Username: `redis_pukalakkat_test_writer`
- Host: `veyviz-tenants-redis-publisher.tail4507f4.ts.net`
- Port: `16379`
- TLS with CA verification: `true`
- Connectivity refresh:
  `artifacts/product-readiness/redis-publisher-pukalakkatt-connectivity-refresh-20260705.json`
- Single-tenant ACL refresh:
  `artifacts/product-readiness/redis-publisher-pukalakkatt-single-tenant-refresh-20260705.json`

Fresh results:

- External Redis TLS PING: `passed`
- Allowed tenant streams accepted: `5/5`
- Wrong-tenant stream denied: `passed`
- Raw shared stream denied: `passed`
- Payload tenant mismatch was injected for bridge rejection.

The fresh Redis refresh did not re-read the internal dead-letter stream, so the
per-message dead-letter proof remains inherited from the existing stronger
final proof:
`artifacts/product-readiness/redis-publisher-tcp-final-proof.json`.

## Secret Handling

- Bootstrap token printed or committed: `false`
- Redis password printed or committed: `false`
- Full Redis credential URL stored: `false`
- Certificate key material committed: `false`

This keeps these blockers closed:

- `SERVICE-CLIENT-PUK-MATERIAL`
- `REDIS-PUBLISHER-TCP`
