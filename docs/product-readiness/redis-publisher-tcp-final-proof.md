# Redis Publisher TCP Final Proof

Generated: 2026-07-05T08:29:36Z

## Result

Final status: `PASSED`

The external Redis publisher path for `pukalakkatt-builders` proved TCP/TLS
connectivity, authenticated PING, valid tenant-scoped XADD, wrong-tenant stream
ACL denial, and raw shared stream denial using the latest operator-provided Puk
publisher handoff.

Payload-level tenant mismatch is also proven. Redis ACL denies invalid stream
names, while the Redis publisher bridge inspects the payload tenant and writes a
tenant-scoped dead-letter when the payload tenant differs from the stream
tenant.

## Safe Evidence

- Publisher ID: `pukalakkat-test`
- Username: `redis_pukalakkat_test_writer`
- Host: `veyviz-tenants-redis-publisher.tail4507f4.ts.net`
- Port: `16379`
- TLS with CA verification: `true`
- CA certificate reference: `C:/Users/rahul/Downloads/veyviz-redis-ca (3).crt`
- Allowed tenant streams:
  - `tenant:pukalakkatt-builders:img:stream`
  - `tenant:pukalakkatt-builders:analytics:footfall`
  - `tenant:pukalakkatt-builders:analytics:stream`
  - `tenant:pukalakkatt-builders:analytics:perimeter`
  - `tenant:pukalakkatt-builders:analytics:lnpr`

No Redis password or credential URL was printed or committed.

## Checks

- TLS PING: `passed`
- Valid Pukalakkatt tenant stream XADD: `passed`
- Wrong-tenant stream denied by ACL: `passed`
- Raw shared stream denied by ACL: `passed`
- Bridge source contract rejects payload tenant mismatch: `passed`
- Live bridge/dead-letter observation for payload tenant mismatch: `passed`

Live dead-letter evidence:

- Source stream: `tenant:pukalakkatt-builders:img:stream`
- Source message ID: `1783239840084-0`
- Dead-letter stream: `tenant:pukalakkatt-builders:redis-publisher:dead-letter`
- Dead-letter ID: `1783239840086-0`
- Reason: `payload_tenant_mismatch`
- Payload tenant ID recorded by bridge: `kgf-studio`
- Internal target stream: `img:stream`

Focused source verification:

```text
pnpm --filter @veyviz/redis-publisher-bridge test -- redis-publisher-bridge.spec.ts redis-publisher-worker.spec.ts runtime-config.spec.ts
```

Result: `15/15` tests passed.

## Remaining Required Proof

None for Redis publisher TCP. This proof does not make the full production
readiness decision green because other blocker domains remain open.
