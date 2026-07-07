# V8 Authorization Review

This chapter review covers the OWASP ASVS v5.0.0 Level 2 authorization requirements that are applicable to the current Hub Dashboard authorization model.

## Product authorization model

- Authorization is defined as `service.resource.action` permissions with optional scope and contextual constraints, documented in `docs/iam-gcp-inspired-authorization-model.md`.
- The gateway enforces operation-level permissions with `@RequirePermission(...)` and `@Roles(...)` decorators, and forwards tenant context with `@Tenant()`.
- The topology service requires `tenantId` on internal messages and applies tenant and scope filters before returning or mutating protected resources.

## Scope boundary for field-level authorization

- The current IAM model does not define field-level permission keys or partial-object authorization semantics.
- The current APIs are resource-level operations; they do not advertise different readable or writable fields per role on the same resource.
- Because there is no field-level authorization feature in scope today, ASVS rows `V8.1.2` and `V8.2.3` are recorded as `N/A` rather than falsely claimed as implemented.

## Evidence references

- Documentation: `docs/iam-gcp-inspired-authorization-model.md`, `docs/oidc-keycloak.md`
- Operation-level enforcement: `services/api-gateway/src/auth/permissions.guard.ts`, `services/api-gateway/src/api/sites/sites.controller.ts`, `services/api-gateway/src/api/live/live.controller.ts`
- Data-specific and tenant-specific controls: `services/topology/src/services/iam.service.ts`, `services/topology/src/domains/topology/topology.service.ts`
- Automated proof: `docs/security/asvs/v5.0.0-L2/evidence/automated-latest.json`
