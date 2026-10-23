# Forensics dependency routing repair — 2026-10-02

The connected synthetic staging search has a committed Watchlist face and readable recording, but its POST returns 500. This repair addresses the first failed dependency, not completed AI search execution.

## Cause and source correction

`ForensicsOwnerFacade.hydrateStart` first resolves `iam.allowed_cameras.resolve`. `ForensicsDependencyFacadeService.clientFor` previously defaulted that command to Topology. Only IAM has that handler. The separate facade runtime uses `node dist/dependency-facade-main`; it is a role of the Forensics service image.

Changed only `services/forensics/src/dependencies/dependency-facade.service.ts` and its focused spec. IAM now has an explicit client on its existing host/port contract (`iam-service:7013`), using the existing verified TLS client factory and `IAM_INTERNAL_SERVICE_TOKEN` / `_FILE`. A missing dedicated credential refuses forwarding. Shutdown closes that client. Other command destinations and credentials remain covered by regression checks.

## Executable evidence

- Added route regression failed before the correction: IAM camera scope expected, Topology result returned.
- `forensics-routing-regression.log`: three focused suites, 21 checks passed (routing, owner facade, RPC exception filter).
- `forensics-real-routing.cjs` / `.json`: actual Nest TCP facade, IAM controller/domain, Topology controller/reference client, Watchlist and Recordings owners with isolated real Mongo records. Old dispatch reproduces the exact remote missing-handler message at Topology and generic `Internal server error` after the facade. Fixed dispatch hydrates the selected person/recording with real scoped authorization. Wrong dedicated/platform credentials, unpermitted camera and foreign tenant/recording fail. UUID fixtures retained.
- `forensics-tls-refusal.cjs` / `.json`: actual valid TLS handshake passes; wrong CA, wrong server name and missing CA outside test mode refuse.
- Current Forensics and IAM TypeScript service builds passed.
- `forensics-deployed-route.json`: sanitized read-only deployment/config observation. Deployed facade has Topology routing and global TLS enabled; its selected IAM route/token-file fields are absent.

The multi-owner integration uses loopback plaintext transport and an explicitly substituted storage signing adapter. It does not prove GCS media availability, Forensics PostgreSQL persistence, AI assignment/configuration, dispatch or result completion. The separate connected staging recording artifact proves the real uploaded clip; this test does not replace it.

Root owns the corresponding chart correction: dedicated existing IAM token CSI mount, IAM host/port/TLS route, facade egress and IAM ingress on 7013. No deployment or secret payload read occurred. Deployed search acceptance remains blocked until authorized rollout and fresh connected execution.
