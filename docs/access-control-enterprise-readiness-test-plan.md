# Access Control Enterprise Readiness Test Plan

Status: Phase 1 non-stream hardening implemented locally. Live HD, PTZ, and RTSP fallback checks are deferred until the media-stream worktree is merged, because those files are under active parallel changes.

## Phase 1 Scope

- Service-client sync config writes require service identity configuration permission.
- Generic integration config no longer accepts adjacent-domain watchlist permission.
- Global alert taxonomy is separated from LPR-only settings access.
- Forensics search execution and status reads are camera-scope checked.
- Approved URL forensics sources require camera context.
- Report API routes require human report roles plus per-route permissions.
- Report and service-client setup frontends avoid protected fetches before access is confirmed.
- mTLS service-client and device identity is derived from verified certificate material, not caller-supplied identity headers.
- mTLS certificates are checked against active tenant-bound topology records.
- Device mTLS action routes fail closed on missing IAM permission.
- Redis publisher ACL export excludes expired active grants.

## Required Local Gates

Run these before VM deployment:

```powershell
pnpm --filter @veyviz/shared run build
pnpm --filter @veyviz/web run test -- access-control.spec.ts --runInBand
pnpm --filter @veyviz/api-gateway run test -- api/service-clients/service-clients.controller.spec.ts api/integrations/integrations.controller.spec.ts api/alert-types/alert-types.controller.spec.ts api/reports/reports.controller.spec.ts auth/device-mtls-identity.spec.ts auth/service-client-mtls-identity.spec.ts auth/device-mtls.guard.spec.ts auth/mtls-certificate-status.service.spec.ts api/forensics/forensics.service.spec.ts --runInBand
pnpm --filter @veyviz/topology run test -- redis-publisher-access.service.spec.ts --runInBand
git diff --check
```

## API Permission Matrix

Verify each fixed route with these caller types:

- Human tenant admin with required permission: allow.
- Human viewer with required read permission: allow read-only routes, deny mutation routes.
- Human with read-only or adjacent-domain permission: deny all writes.
- Human from different tenant: deny or not found.
- Service-client principal: deny human-only report and service-client admin APIs.
- Device principal: deny non-device admin APIs.
- Revoked or expired mTLS principal: deny.
- Internal token: allow only explicitly internal routes.

Routes:

- Service-client topology-sync GET and PUT.
- Service-client watchlist-sync GET and PUT.
- Generic integrations GET and PUT.
- Alert taxonomy create, update, delete, load defaults.
- Report run, summary, upload, template-data, template-html, recipients GET, recipients PUT.
- Device CSR, rotate-cert, publish-ticket.
- Forensics searches POST and searches/:id GET.

## Scope And Tenant Matrix

For scoped permissions, test:

- Global permission.
- Site-scoped permission.
- Zone-scoped permission.
- Camera-scoped permission.
- No matching scope.
- Wrong camera for recording source.
- Wrong camera for approved URL source.
- Same principal ID in two tenants.
- Same device or service-client ID in two tenants.
- Matching cert fingerprint in wrong tenant lookup.

Forensics-specific cases:

- User scoped to `cam-01` starts recording search on `cam-01`: allow.
- User scoped to `cam-01` starts recording search on `cam-02`: deny before signed URL.
- User scoped to `cam-01` starts approved URL search without `cameraId`: deny.
- User scoped to `cam-01` starts approved URL search with `cameraId=cam-02`: deny.
- User who created a `cam-02` job later loses `cam-02` read scope: job read returns not found.

## Frontend No-Leak Matrix

Direct URL loads as a low-privilege authenticated user must show a clean no-access state and must not make protected data fetches before effective access is known.

Pages:

- Reports.
- Reports template.
- Service-client setup.
- IAM.
- Settings.
- Analytics.
- Inventory.

Assertions:

- No protected `/web-api/*` request before access confirmation.
- No stale protected data appears while access is loading.
- Mutation controls are absent or disabled without write permission.
- Navigation menu and direct route gate agree.

## mTLS And Edge Matrix

Service-client and device ingress:

- Valid active cert with matching tenant/principal/fingerprint: allow.
- Caller-supplied `x-service-client-id` conflicts with cert identity: cert identity wins.
- Caller-supplied `x-device-id` conflicts with cert identity: cert identity wins.
- Caller-supplied tenant conflicts with cert SAN tenant: cert SAN tenant wins.
- Revoked cert: deny.
- Expired cert: deny.
- Missing topology cert record: deny.
- Wrong tenant cert record: deny.
- Machine ingress through Caddy strips caller-supplied identity headers before forwarding trusted cert headers.

## Redis Publisher Matrix

- Active non-expired grant included in ACL.
- Expired active grant excluded.
- `expiresAt == now` excluded.
- Revoked grant excluded.
- Missing expiry included when status is active.
- Password plaintext never appears in ACL or lifecycle responses.

## Compatibility Checks

- Existing seeded admin, viewer, report operator, service-client admin, watchlist admin, LPR admin, and device admin roles see intended pages/actions.
- Watchlist admins without service-client config permission see no watchlist sync mutation UI.
- Read-only topology/support users can still read safe sync diagnostics, with no secret material returned.
- Scheduled/internal report flows use a non-human path if required; public report APIs remain human-role gated.
- Migrated devices without action permissions fail with clear errors; migrated devices with seeded action permissions pass.

## Deferred Stream Gates

Run after the media-stream worktree is merged:

- HD enable/disable checks target camera authorization before bridge publish.
- PTZ checks target camera authorization before bridge publish.
- PTZ UI sends canonical external camera ID, not registry row ID.
- RTSP/static viewer/internal fallback cannot read arbitrary camera paths unless explicitly intended and documented.
- Live/stream tests cover tenant, camera, and role/scope combinations.

## Deployment Gate

Do not deploy until:

- All required local gates pass.
- Media-stream deferred gates are either fixed and tested or explicitly accepted as known risk.
- `pnpm run release:docker:verify` passes.
- Live rollout, if requested later, uses the repo deploy runbook and post-deploy auth matrix.
