# Outbound Target Policy

## Purpose

The application enforces an explicit outbound allowlist for server-side HTTP fetches so that runtime code cannot be redirected to arbitrary hosts, protocols, or ports.

## Web BFF controls

- The Next.js BFF resolves upstream service bases through [upstream-policy.ts](/D:/AcumenBridge/Repo/Veyviz-app/hub_dashboard/apps/web/lib/server/upstream-policy.ts).
- Each proxy route uses a route-specific allowlist for:
  - core API upstreams
  - topology upstreams
  - alerts upstreams
  - reports upstreams
  - MQTT bridge upstreams
  - MediaMTX WHEP upstreams
- Allowed targets are restricted by hostname, protocol, port, and optional path prefix.
- URLs containing embedded credentials are rejected.

## API gateway controls

- Gateway-side server fetches go through [internal-fetch.ts](/D:/AcumenBridge/Repo/Veyviz-app/hub_dashboard/services/api-gateway/src/common/internal-fetch.ts).
- Each caller passes a labeled outbound policy that enumerates the only permitted base URL for that dependency.
- The outbound policy checker in [outbound-target-policy.ts](/D:/AcumenBridge/Repo/Veyviz-app/hub_dashboard/services/api-gateway/src/common/outbound-target-policy.ts) rejects:
  - hosts outside the allowlist
  - path drift outside the approved base
  - URLs with embedded credentials

## Verification

- Web allowlist regression tests: [upstream-policy.spec.ts](/D:/AcumenBridge/Repo/Veyviz-app/hub_dashboard/apps/web/lib/server/upstream-policy.spec.ts)
- Gateway allowlist regression tests: [outbound-target-policy.spec.ts](/D:/AcumenBridge/Repo/Veyviz-app/hub_dashboard/services/api-gateway/src/common/outbound-target-policy.spec.ts)
- Gateway fetch fail-closed tests: [internal-fetch.spec.ts](/D:/AcumenBridge/Repo/Veyviz-app/hub_dashboard/services/api-gateway/src/common/internal-fetch.spec.ts)
