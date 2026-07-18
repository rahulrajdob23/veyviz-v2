import { BadRequestException, Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import {
  IAM_DEMO_ACCESS_BOOTSTRAP_COMMAND,
  IAM_DEVICE_RUNTIME_DELETE_COMMAND,
  IAM_DEVICE_RUNTIME_RECONCILE_COMMAND,
  type IamCommandEnvelope,
  type IamDemoAccessBootstrapInput,
  type IamPrincipalType,
} from '@veyviz/contracts';
import { IamService, type PermissionResolveContext } from './domain/iam.service';
import { SessionRevocationsService } from './domain/session-revocations.service';
import { TopologyCameraReferencesClient } from './clients/topology-camera-references.client';
import {
  KeycloakAdminService,
  type TenantDiscoveryCandidate,
  type UserDisplayNameHints,
} from './clients/keycloak-admin.service';
import { requireInternalServiceToken } from './internal-auth';
import {
  AuthorizationSnapshotSigner,
  parseAuthorizationSnapshotContext,
} from './domain/authorization-snapshot-signer';

@Controller()
export class IamController {
  constructor(
    private readonly iam: IamService,
    private readonly revocations: SessionRevocationsService,
    private readonly cameraReferences: TopologyCameraReferencesClient,
    private readonly keycloak: KeycloakAdminService,
    private readonly authorizationSnapshots: AuthorizationSnapshotSigner =
      new AuthorizationSnapshotSigner(),
  ) {}

  @MessagePattern({ cmd: IAM_DEVICE_RUNTIME_RECONCILE_COMMAND })
  reconcileDeviceRuntime(@Payload() payload: IamCommandEnvelope) {
    const body = this.body(payload);
    return this.iam.reconcileDeviceRuntimeAccess({
      tenantId: this.tenant(payload),
      deviceId: this.requiredString(body.deviceId, 'deviceId'),
      enabled: body.enabled !== false,
      requestId: this.requestId(payload),
    });
  }

  @MessagePattern({ cmd: IAM_DEVICE_RUNTIME_DELETE_COMMAND })
  deleteDeviceRuntime(@Payload() payload: IamCommandEnvelope) {
    const body = this.body(payload);
    return this.iam.reconcileDeviceRuntimeAccess({
      tenantId: this.tenant(payload),
      deviceId: this.requiredString(body.deviceId, 'deviceId'),
      enabled: false,
      requestId: this.requestId(payload),
    });
  }

  @MessagePattern({ cmd: IAM_DEMO_ACCESS_BOOTSTRAP_COMMAND })
  bootstrapDemoAccess(@Payload() payload: IamCommandEnvelope) {
    const body = this.body(payload);
    return this.iam.bootstrapDemoAccess({
      tenantId: this.tenant(payload),
      actorId: this.actor(payload),
      permissions: this.objectList(body.permissions, 'permissions'),
      roles: this.objectList(body.roles, 'roles'),
      bindings: this.objectList(body.bindings, 'bindings'),
    } satisfies IamDemoAccessBootstrapInput);
  }

  @MessagePattern({ cmd: 'iam.permissions.list' })
  listPermissions(@Payload() payload: IamCommandEnvelope) {
    this.authorize(payload);
    return this.iam.listPermissions();
  }

  @MessagePattern({ cmd: 'iam.permissions.upsert' })
  upsertPermission(@Payload() payload: IamCommandEnvelope) {
    return this.iam.upsertPermission(this.body(payload), this.tenant(payload), this.actor(payload));
  }

  @MessagePattern({ cmd: 'iam.permissions.delete' })
  deletePermission(@Payload() payload: IamCommandEnvelope) {
    this.authorize(payload);
    return this.iam.deletePermission(this.id(payload), this.tenant(payload), this.actor(payload));
  }

  @MessagePattern({ cmd: 'iam.permissions.resolve' })
  async resolvePermissions(@Payload() payload: IamCommandEnvelope) {
    const body = this.body(payload);
    const tenantId = this.tenant(payload);
    const principalId = this.requiredString(body.principalId, 'principalId');
    const principalType = this.principalType(body.principalType);
    const permissionContext = this.optionalContext(body.context);
    const response = await this.iam.resolvePrincipalPermissions(
      tenantId,
      principalId,
      principalType,
      permissionContext,
      this.requestId(payload),
    );
    return this.authorizationSnapshots.attach(
      response,
      this.snapshotBinding(
        body.authorizationContext,
        tenantId,
        principalType,
        principalId,
        this.permissionContextScopes(permissionContext),
      ),
    );
  }

  @MessagePattern({ cmd: 'iam.permissions.resolve_any_scope' })
  async resolveAnyScope(@Payload() payload: IamCommandEnvelope) {
    const body = this.body(payload);
    const allowed = await this.iam.hasPrincipalPermissionInAnyScope({
      tenantId: this.tenant(payload),
      principalType: this.principalType(body.principalType),
      principalId: this.requiredString(body.principalId, 'principalId'),
      requiredPermissions: [this.requiredString(body.permissionId, 'permissionId')],
      sourceIp: this.optionalString(body.sourceIp),
      requestId: this.requestId(payload),
    });
    return { allowed };
  }

  @MessagePattern({ cmd: 'iam.permissions.resolve_allowed_in_any_scope' })
  async resolveAllowedInAnyScope(@Payload() payload: IamCommandEnvelope) {
    const body = this.body(payload);
    const requiredPermissions = this.stringList(body.requiredPermissions);
    if (!requiredPermissions.length)
      throw new BadRequestException('requiredPermissions is required');
    const tenantId = this.tenant(payload);
    const principalType = this.principalType(body.principalType);
    const principalId = this.requiredString(body.principalId, 'principalId');
    const sourceIp = this.optionalString(body.sourceIp);
    const response = await this.iam.resolvePrincipalPermissionsInAnyScope({
      tenantId,
      principalType,
      principalId,
      requiredPermissions,
      sourceIp,
      requestId: this.requestId(payload),
    });
    return this.authorizationSnapshots.attach(
      response,
      this.snapshotBinding(
        body.authorizationContext,
        tenantId,
        principalType,
        principalId,
        [
          ...requiredPermissions.map((permission) => `permission:${permission}`),
          ...(sourceIp ? [`source-ip:${sourceIp}`] : []),
        ],
      ),
    );
  }

  @MessagePattern({ cmd: 'iam.allowed_cameras.resolve' })
  async resolveAllowedCameras(@Payload() payload: IamCommandEnvelope) {
    const body = this.body(payload);
    const tenantId = this.tenant(payload);
    const principalType = this.principalType(body.principalType);
    const principalIds = this.stringList(body.principalIds);
    const permissionId = this.requiredString(body.permissionId, 'permissionId');
    if (!principalIds.length) throw new BadRequestException('principalIds is required');

    const suppliedCameras = Array.isArray(body.cameras)
      ? body.cameras.filter(
          (camera): camera is { cameraId: string; siteId?: string; zoneId?: string } =>
            Boolean(
              camera &&
                typeof camera === 'object' &&
                typeof (camera as { cameraId?: unknown }).cameraId === 'string',
            ),
        )
      : undefined;
    const references = suppliedCameras ? [] : await this.cameraReferences.list(tenantId);
    const cameras =
      suppliedCameras ?? this.cameraReferences.toPermissionCameras(references, principalType);
    const allowed = await this.iam.resolveAllowedCameraIdsForPermission({
      tenantId,
      principalType,
      principalIds,
      permissionId,
      sourceIp: this.optionalString(body.sourceIp),
      requestId: this.requestId(payload),
      cameras,
    });
    const expanded = new Set<string>();
    if (suppliedCameras) {
      for (const cameraId of allowed) expanded.add(cameraId);
    } else {
      for (const reference of references) {
        const identifiers = [reference.id, reference.cameraId]
          .map((value) => value?.trim())
          .filter((value): value is string => Boolean(value));
        if (!identifiers.some((value) => allowed.has(value))) continue;
        if (reference.id?.trim()) expanded.add(reference.id.trim());
        if (principalType !== 'client' && reference.cameraId?.trim())
          expanded.add(reference.cameraId.trim());
      }
    }
    const sourceIp = this.optionalString(body.sourceIp);
    return this.authorizationSnapshots.attach(
      { data: [...expanded] },
      this.snapshotBinding(
        body.authorizationContext,
        tenantId,
        principalType,
        principalIds.length === 1 ? principalIds[0] : '',
        [
          `permission:${permissionId}`,
          ...(sourceIp ? [`source-ip:${sourceIp}`] : []),
        ],
      ),
    );
  }

  @MessagePattern({ cmd: 'iam.roles.list' })
  listRoles(@Payload() payload: IamCommandEnvelope) {
    return this.iam.listRoles(this.tenant(payload));
  }

  @MessagePattern({ cmd: 'iam.roles.upsert' })
  upsertRole(@Payload() payload: IamCommandEnvelope) {
    return this.iam.upsertRole(
      this.body(payload),
      this.tenant(payload),
      this.actor(payload),
      payload.id,
    );
  }

  @MessagePattern({ cmd: 'iam.roles.seed-built-in' })
  seedBuiltInRoles(@Payload() payload: IamCommandEnvelope) {
    return this.iam.seedBuiltInRoles(
      this.tenant(payload),
      this.actor(payload),
      this.requestId(payload),
    );
  }

  @MessagePattern({ cmd: 'iam.roles.delete' })
  deleteRole(@Payload() payload: IamCommandEnvelope) {
    return this.iam.deleteRole(this.id(payload), this.tenant(payload), this.actor(payload));
  }

  @MessagePattern({ cmd: 'iam.roles.migrate-legacy-permissions' })
  migrateLegacyPermissions(@Payload() payload: IamCommandEnvelope) {
    return this.iam.migrateLegacyRolePermissions(this.tenant(payload), this.actor(payload));
  }

  @MessagePattern({ cmd: 'iam.bindings.list' })
  listBindings(@Payload() payload: IamCommandEnvelope) {
    return this.iam.listBindings(this.tenant(payload));
  }

  @MessagePattern({ cmd: 'iam.bindings.upsert' })
  upsertBinding(@Payload() payload: IamCommandEnvelope) {
    return this.iam.upsertBinding(
      this.body(payload),
      this.tenant(payload),
      this.actor(payload),
      payload.id,
    );
  }

  @MessagePattern({ cmd: 'iam.bindings.delete' })
  deleteBinding(@Payload() payload: IamCommandEnvelope) {
    return this.iam.deleteBinding(this.id(payload), this.tenant(payload), this.actor(payload));
  }

  @MessagePattern({ cmd: 'iam.revocations.create' })
  async createRevocation(@Payload() payload: IamCommandEnvelope) {
    const body = this.body(payload);
    const revoked = await this.revocations.revoke({
      tenantId: this.tenant(payload),
      sid: this.optionalString(body.sid),
      jti: this.optionalString(body.jti),
      revokedBy: this.optionalString(payload.actorId),
      reason: this.optionalString(body.reason),
      expiresAt: body.expiresAt ? new Date(body.expiresAt as string | number) : undefined,
    });
    return { data: revoked };
  }

  @MessagePattern({ cmd: 'iam.revocations.check' })
  async checkRevocation(@Payload() payload: IamCommandEnvelope) {
    const body = this.body(payload);
    return {
      revoked: this.optionalString(body.sidHash)
        ? await this.revocations.isSessionHashRevoked(
            this.tenant(payload),
            this.optionalString(body.sidHash)!,
          )
        : await this.revocations.isRevoked(
            this.tenant(payload),
            this.optionalString(body.sid),
            this.optionalString(body.jti),
          ),
    };
  }

  @MessagePattern({ cmd: 'iam.revocations.list' })
  listRevocations(@Payload() payload: IamCommandEnvelope) {
    return this.revocations.list(this.tenant(payload));
  }

  @MessagePattern({ cmd: 'iam.users.list' })
  listUsers(@Payload() payload: IamCommandEnvelope) {
    const body = this.body(payload);
    return this.keycloak.listUsers(
      this.tenant(payload),
      this.optionalString(body.query),
      this.optionalNumber(body.limit),
    );
  }

  @MessagePattern({ cmd: 'iam.users.discover-tenants-by-email' })
  discoverTenantsByUserEmail(@Payload() payload: IamCommandEnvelope) {
    const body = this.body(payload);
    const tenants = Array.isArray(body.tenants)
      ? body.tenants.filter(this.isTenantDiscoveryCandidate)
      : [];
    return this.keycloak.discoverTenantsByUserEmail(
      this.requiredString(body.email, 'email'),
      tenants,
    );
  }

  @MessagePattern({ cmd: 'iam.users.display-name.resolve' })
  async resolveUserDisplayName(@Payload() payload: IamCommandEnvelope) {
    const body = this.body(payload);
    const displayName = await this.keycloak.resolveUserDisplayName(
      this.tenant(payload),
      this.optionalString(body.userId),
      this.object(body.hints) as UserDisplayNameHints,
    );
    return { displayName };
  }

  @MessagePattern({ cmd: 'iam.user-sessions.list' })
  listUserSessions(@Payload() payload: IamCommandEnvelope) {
    const body = this.body(payload);
    return this.keycloak.listUserSessions(
      this.tenant(payload),
      this.requiredString(body.userId, 'userId'),
    );
  }

  @MessagePattern({ cmd: 'iam.user-sessions.logout-own' })
  async logoutOwnSessions(@Payload() payload: IamCommandEnvelope) {
    const body = this.body(payload);
    const mode = this.requiredString(body.mode, 'mode');
    if (!['session', 'others', 'all'].includes(mode)) {
      throw new BadRequestException('invalid session logout mode');
    }
    const tenantId = this.tenant(payload);
    const userId = this.requiredString(body.userId, 'userId');
    return this.keycloak.logoutOwnSessions(
      tenantId,
      userId,
      mode as 'session' | 'others' | 'all',
      this.optionalString(body.sessionId),
      async (sessionIds) => {
        await this.revocations.revokeMany({
          tenantId,
          sessionIds,
          revokedBy: userId,
          reason: `mobile_logout_${mode}`,
        });
      },
    );
  }

  @MessagePattern({ cmd: 'iam.user-sessions.logout' })
  async logoutUserSessions(@Payload() payload: IamCommandEnvelope) {
    const body = this.body(payload);
    const tenantId = this.tenant(payload);
    const userId = this.requiredString(body.userId, 'userId');
    await this.revocations.invalidatePrincipal({
      tenantId,
      principalType: 'user',
      principalId: userId,
      reason: 'admin_user_sessions_logout',
    });
    return this.keycloak.logoutUserSessions(tenantId, userId);
  }

  @MessagePattern({ cmd: 'iam.user-sessions.logout-all' })
  async logoutAllSessions(@Payload() payload: IamCommandEnvelope) {
    const tenantId = this.tenant(payload);
    await this.revocations.revokeTenantSessions({
      tenantId,
      reason: 'admin_tenant_sessions_logout',
    });
    return this.keycloak.logoutAllSessions(tenantId);
  }

  @MessagePattern({ cmd: 'iam.users.disable' })
  async disableUser(@Payload() payload: IamCommandEnvelope) {
    const body = this.body(payload);
    const tenantId = this.tenant(payload);
    const userId = this.requiredString(body.userId, 'userId');
    await this.revocations.invalidatePrincipal({
      tenantId,
      principalType: 'user',
      principalId: userId,
      reason: 'admin_user_disabled',
    });
    return this.keycloak.disableUser(tenantId, userId);
  }

  @MessagePattern({ cmd: 'iam.users.delete' })
  async deleteUser(@Payload() payload: IamCommandEnvelope) {
    const body = this.body(payload);
    const tenantId = this.tenant(payload);
    const userId = this.requiredString(body.userId, 'userId');
    await this.revocations.invalidatePrincipal({
      tenantId,
      principalType: 'user',
      principalId: userId,
      reason: 'admin_user_deleted',
    });
    return this.keycloak.deleteUser(tenantId, userId);
  }

  private authorize(payload: IamCommandEnvelope) {
    requireInternalServiceToken(payload);
  }

  private tenant(payload: IamCommandEnvelope) {
    this.authorize(payload);
    return this.requiredString(payload.tenantId, 'tenantId');
  }

  private actor(payload: IamCommandEnvelope) {
    return this.requiredString(payload.actorId, 'actorId');
  }

  private id(payload: IamCommandEnvelope) {
    return this.requiredString(payload.id, 'id');
  }

  private body(payload: IamCommandEnvelope) {
    this.authorize(payload);
    if (!payload.body || typeof payload.body !== 'object')
      throw new BadRequestException('body is required');
    return payload.body;
  }

  private principalType(value: unknown): IamPrincipalType {
    const normalized = this.requiredString(value, 'principalType');
    if (!['user', 'client', 'device'].includes(normalized))
      throw new BadRequestException('invalid principalType');
    return normalized as IamPrincipalType;
  }

  private snapshotBinding(
    value: unknown,
    tenantId: string,
    principalType: IamPrincipalType,
    principalId: string,
    scopes: string[],
  ) {
    const context = parseAuthorizationSnapshotContext(value);
    if (!context) return undefined;
    return { ...context, tenantId, principalType, principalId, scopes };
  }

  private permissionContextScopes(context?: PermissionResolveContext) {
    if (!context) return [];
    return [
      ...(context.siteId ? [`site:${context.siteId}`] : []),
      ...(context.zoneId ? [`zone:${context.zoneId}`] : []),
      ...(context.cameraId ? [`camera:${context.cameraId}`] : []),
      ...(context.sourceIp ? [`source-ip:${context.sourceIp}`] : []),
    ];
  }

  private optionalContext(value: unknown): PermissionResolveContext | undefined {
    return value && typeof value === 'object' ? (value as PermissionResolveContext) : undefined;
  }

  private stringList(value: unknown) {
    return Array.isArray(value)
      ? [
          ...new Set(
            value
              .map((entry) => this.optionalString(entry))
              .filter((entry): entry is string => Boolean(entry)),
          ),
        ]
      : [];
  }

  private requiredString(value: unknown, name: string) {
    const normalized = this.optionalString(value);
    if (!normalized) throw new BadRequestException(`${name} is required`);
    return normalized;
  }

  private optionalString(value: unknown) {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  }

  private optionalNumber(value: unknown) {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  }

  private object(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  private objectList(value: unknown, name: string): Array<Record<string, unknown>> {
    if (
      !Array.isArray(value) ||
      value.some((entry) => !entry || typeof entry !== 'object' || Array.isArray(entry))
    ) {
      throw new BadRequestException(`${name} must be an array of objects`);
    }
    return value as Array<Record<string, unknown>>;
  }

  private isTenantDiscoveryCandidate(value: unknown): value is TenantDiscoveryCandidate {
    if (!value || typeof value !== 'object') return false;
    const candidate = value as Record<string, unknown>;
    return typeof candidate.realm === 'string' && typeof candidate.displayName === 'string';
  }

  private requestId(payload: IamCommandEnvelope) {
    return this.optionalString(payload.requestId);
  }
}
