export const IAM_OWNER_SERVICE = 'iam-service' as const;

export const IAM_DEMO_ACCESS_BOOTSTRAP_COMMAND = 'iam.demo-access.bootstrap' as const;
export const IAM_DEVICE_RUNTIME_RECONCILE_COMMAND = 'iam.device-runtime.reconcile' as const;
export const IAM_DEVICE_RUNTIME_DELETE_COMMAND = 'iam.device-runtime.delete' as const;
/**
 * Pack 03 step 5 / WI-3. Pinned here so the tenancy adapter
 * (`services/tenancy/src/identity-provisioner.ts`, `IAM_PROVISIONER_COMMANDS`) and IAM's handler
 * cannot drift on spelling. Contract: `delivery/contract-requests/l1-2.md`.
 *
 * A `*_INTERNAL_COMMANDS` OBJECT, not a standalone constant, and the shape is load-bearing:
 * `tools/architecture/generate-architecture-inventory.mjs:301` resolves an `@MessagePattern` cmd
 * only from a string literal or a DOTTED member of exactly this idiom
 * (`scanSharedInternalCommandConstants`, :271). A bare imported identifier matches neither, so a
 * handler decorated with one silently drops out of the governed command catalog — measured, not
 * assumed: switching this decorator to a bare constant deleted `iam.tenant.bootstrap-roles` from
 * `internal-command-catalog.ts`, and it is why `iam.demo-access.bootstrap` and
 * `iam.device-runtime.reconcile` are absent from it today.
 */
export const IAM_INTERNAL_COMMANDS = {
  tenantBootstrapRoles: 'iam.tenant.bootstrap-roles',
} as const;

export const IAM_OWNER_COMMANDS = [
  'iam.allowed_cameras.resolve',
  'iam.bindings.delete',
  'iam.bindings.list',
  'iam.bindings.upsert',
  IAM_DEMO_ACCESS_BOOTSTRAP_COMMAND,
  IAM_DEVICE_RUNTIME_DELETE_COMMAND,
  IAM_DEVICE_RUNTIME_RECONCILE_COMMAND,
  'iam.permissions.delete',
  'iam.permissions.list',
  'iam.permissions.resolve',
  'iam.permissions.resolve_allowed_in_any_scope',
  'iam.permissions.resolve_any_scope',
  'iam.permissions.upsert',
  'iam.revocations.check',
  'iam.revocations.create',
  'iam.revocations.list',
  'iam.roles.delete',
  'iam.roles.list',
  'iam.task-roles.resolve.v1',
  'iam.roles.migrate-legacy-permissions',
  'iam.roles.seed-built-in',
  'iam.roles.upsert',
  IAM_INTERNAL_COMMANDS.tenantBootstrapRoles,
] as const;

export type IamOwnerCommand = (typeof IAM_OWNER_COMMANDS)[number];

export type IamPrincipalType = 'user' | 'client' | 'device';

export type IamDeviceRuntimeReconcileInput = {
  tenantId: string;
  deviceId: string;
  enabled: boolean;
  requestId?: string;
};

export type IamDemoAccessBootstrapInput = {
  tenantId: string;
  actorId: string;
  permissions: Array<Record<string, unknown>>;
  roles: Array<Record<string, unknown>>;
  bindings: Array<Record<string, unknown>>;
};

/**
 * `iam.tenant.bootstrap-roles` request body. Three fields, and deliberately no role list and no
 * permission list: the grant is DERIVED from the entitlement snapshot the pointer names, so a
 * caller cannot decide what a tenant's admin may do. `tenantId` on the envelope carries the realm.
 */
export type IamTenantBootstrapRolesInput = {
  /** Tenant aggregate id (UUID). Audit correlation only — never an authorization key. */
  tenantAggregateId: string;
  /** Entitlement snapshot pointer, and the ONLY input to what gets granted. */
  planId: string;
  entitlementRevision: number;
};

export type IamPermissionContext = {
  siteId?: string;
  zoneId?: string;
  cameraId?: string;
  sourceIp?: string;
};

export type IamCommandEnvelope = {
  internalToken?: string;
  tenantId?: string;
  actorId?: string;
  id?: string;
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
  writeSource?: string;
  query?: Record<string, unknown>;
  body?: Record<string, unknown>;
};

export const TOPOLOGY_IAM_REFERENCE_COMMAND = 'topology.iam-camera-references.list' as const;
