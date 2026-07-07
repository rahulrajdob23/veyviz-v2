# Pukalakkatt Supplied Material Reconciliation

Generated: 2026-07-05T11:58:53Z

## Result

Final status: `PASSED`

The latest operator-supplied Pukalakkatt service-client bundle and Redis
publisher handoff are reconciled against existing final proof artifacts. The
actual bootstrap token, Redis password, and full Redis credential URL are not
stored in this repository.

## Service Client

- Tenant: `pukalakkatt-builders`
- Service client: `pukalakkattil-test`
- Bundle observed:
  `C:/Users/rahul/Downloads/pukalakkattil-test-bootstrap-bundle-20260705-064832.json`
- Existing proof:
  `artifacts/product-readiness/service-client-puk-final-proof.json`
- Existing proof status: `PASSED`

The existing proof shows the issued certificate is scoped to
`pukalakkatt-builders`, the Pukalakkatt LPR ingest path passed, and the
KGF-style camera/agent path was denied.

## Redis Publisher

- Publisher ID: `pukalakkat-test`
- Username: `redis_pukalakkat_test_writer`
- Host: `veyviz-tenants-redis-publisher.tail4507f4.ts.net`
- Port: `16379`
- TLS with CA verification: `true`
- CA certificate observed:
  `C:/Users/rahul/Downloads/veyviz-redis-ca (3).crt`
- Existing proof:
  `artifacts/product-readiness/redis-publisher-tcp-final-proof.json`
- Existing connectivity proof:
  `artifacts/product-readiness/redis-publisher-tcp-connectivity-pukalakkatt.json`
- Existing proof status: `PASSED`

Allowed streams recorded from the handoff:

- `tenant:pukalakkatt-builders:img:stream`
- `tenant:pukalakkatt-builders:analytics:footfall`
- `tenant:pukalakkatt-builders:analytics:stream`
- `tenant:pukalakkatt-builders:analytics:perimeter`
- `tenant:pukalakkatt-builders:analytics:lnpr`

The existing proof shows TLS PING, valid tenant-scoped XADD, wrong-tenant ACL
denial, raw shared stream denial, and payload tenant mismatch dead-lettering.

## Secret Handling

- Bootstrap token printed or committed: `false`
- Redis password printed or committed: `false`
- Full Redis credential URL printed or committed: `false`
- Certificate/key/password material committed: `false`

## Production Decision Impact

This reconciliation keeps the following blockers closed:

- `SERVICE-CLIENT-PUK-MATERIAL`
- `REDIS-PUBLISHER-TCP`

The overall final production decision remains controlled by
`artifacts/product-readiness/final-production-readiness-after-blocker-burn-go-no-go.json`.
