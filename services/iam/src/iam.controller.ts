import { StaffLabelReadBodySchema } from '@veyviz/contracts/dist/staff-label-read-v1';
import { ref } from '@veyviz/contracts/dist/response-policy-v1';
import { BadRequestException, Controller, ForbiddenException } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { TLSSocket } from 'node:tls';
import { Ctx, MessagePattern, Payload, TcpContext } from '@nestjs/microservices';
import { z } from 'zod';
import {
  IAM_DEMO_ACCESS_BOOTSTRAP_COMMAND,
  IAM_DEVICE_RUNTIME_DELETE_COMMAND,
  IAM_DEVICE_RUNTIME_RECONCILE_COMMAND,
  IAM_INTERNAL_COMMANDS,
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
import { KeycloakProvisionerService } from './domain/keycloak-provisioner.service';
import { TenantRoleBootstrapService } from './domain/tenant-role-bootstrap.service';
import { TenantInvitationService } from './domain/tenant-invitation.service';
import { OperatorRealmBootstrapService } from './domain/operator-realm-bootstrap.service';
import { TenantPurgeService } from './domain/tenant-purge.service';
import { StaffEnabledReadBodySchema } from '@veyviz/contracts/dist/staff-follow-up-v1';

const commandTowerIamToken = z.string().min(1).max(4096).refine(value => !/[^\x21-\x7e]/.test(value));
const commandTowerIamScope = z.object({
  tenantId: ref,
  internalToken: commandTowerIamToken,
  body: z.object({
    subject: ref,
    sid: ref,
    siteId: ref,
    cameras: z.array(z.object({ cameraId: ref, siteId: ref, zoneId: ref.optional() }).strict()).min(1).max(500),
  }).strict().refine(({ siteId, cameras }) =>
    cameras.every(camera => camera.siteId === siteId) && new Set(cameras.map(camera => camera.cameraId)).size === cameras.length),
}).strict();

@Controller()
export class IamController {
  constructor(
    private readonly iam: IamService,
    private readonly revocations: SessionRevocationsService,
    private readonly cameraReferences: TopologyCameraReferencesClient,
    private readonly keycloak: KeycloakAdminService,
    private readonly keycloakProvisioner: KeycloakProvisionerService,
    private readonly authorizationSnapshots: AuthorizationSnapshotSigner = new AuthorizationSnapshotSigner(),
    // Appended last on purpose: `iam.controller.spec.ts` pins `design:paramtypes[4]` and `[5]`, and
    // inserting ahead of the signer would move them. Optional in TYPE only — the module provides
    // it, and the one handler that uses it refuses rather than proceeding without it.
    private readonly tenantRoles?: TenantRoleBootstrapService,
    // Appended after `tenantRoles` for the same reason it was: `design:paramtypes[4]`/`[5]` are
    // pinned by `iam.controller.spec.ts`, so nothing may be inserted ahead of them.
    private readonly invitations?: TenantInvitationService,
    // Appended last for the third time and the same reason: `iam.controller.spec.ts` pins
    // `design:paramtypes[4]`/`[5]`, so nothing may be inserted ahead of them.
    private readonly operatorRealm?: OperatorRealmBootstrapService,
    // Appended last for the FOURTH time and the same reason. `iam.controller.spec.ts` pins
    // `design:paramtypes[4]`/`[5]`; every optional service since has gone on the end, and this one
    // does too rather than sitting beside the provisioner it is related to.
    private readonly tenantPurge?: TenantPurgeService,
  ) {}

  // Keycloak runtime provisioner (pack 03 WI-2). Converge-only and tenant-scoped: the realm
  // is the tenant, taken from the envelope tenantId the internal-RPC adapter already
  // cross-checks, never from a free field in the body. None of the three touches a user or
  // a password — see the module header for why that is a structural property, not a habit.
  //
  // The command names are spelled as literals here, not as the exported constants, because
  // `tools/architecture/generate-architecture-inventory.mjs` only resolves literal `cmd:`
  // values. A constant reference is silently skipped, which is why `iam.demo-access.bootstrap`
  // and both `iam.device-runtime.*` commands are absent from the generated catalog today
  // despite having handlers right here. The constants stay exported for callers to import.

  @MessagePattern({ cmd: 'iam.keycloak.ensure-realm' })
  ensureKeycloakRealm(@Payload() payload: IamCommandEnvelope) {
    const body = this.body(payload);
    return this.keycloakProvisioner.ensureRealm({
      tenantId: this.tenant(payload),
      displayName: this.requiredString(body.displayName, 'displayName'),
    });
  }

  @MessagePattern({ cmd: 'iam.keycloak.ensure-clients' })
  ensureKeycloakClients(@Payload() payload: IamCommandEnvelope) {
    const body = this.body(payload);
    return this.keycloakProvisioner.ensureClients({
      tenantId: this.tenant(payload),
      nativeCredentialLoginEnabled: body.nativeCredentialLoginEnabled === true,
    });
  }

  @MessagePattern({ cmd: 'iam.keycloak.ensure-realm-roles' })
  ensureKeycloakRealmRoles(@Payload() payload: IamCommandEnvelope) {
    const body = this.body(payload);
    const roles = this.stringList(body.roles);
    if (!roles.length) throw new BadRequestException('roles is required');
    return this.keycloakProvisioner.ensureRealmRoles({
      tenantId: this.tenant(payload),
      roles,
    });
  }

  /**
   * Pack 03 step 5. The body is a CLOSED set: the three fields below and nothing else.
   *
   * The four derived names keep their own message because it tells the caller why — a caller that
   * sends `roles` believes it is deciding what a tenant's admin may do. But refusing only those
   * four and ignoring everything else was the same defect one layer out (RCA class 4): a body
   * `tenantId` was silently dropped while the realm came off the envelope, so an envelope naming
   * tenant A with a body naming tenant B mutated A and answered OK. An unknown field is a caller
   * who believes something, and the honest answer is no.
   */
  @MessagePattern({ cmd: IAM_INTERNAL_COMMANDS.tenantBootstrapRoles })
  bootstrapTenantRoles(@Payload() payload: IamCommandEnvelope) {
    const body = this.body(payload);
    for (const derived of ['roles', 'permissionIds', 'permissions', 'entitlements'] as const) {
      if (body[derived] !== undefined) {
        throw new BadRequestException(
          `${derived} is derived from the entitlement snapshot and cannot be supplied by the caller`,
        );
      }
    }
    const accepted = new Set<string>([
      'tenantAggregateId',
      'planId',
      'entitlementRevision',
      // Relayed to the entitlement resolver untouched. NOT validated here beyond being a string:
      // the authority that minted it is the only thing that can judge it, and a shape check here
      // would answer an authorization question in the wrong service.
      'entitlementReadCapability',
    ]);
    const unknown = Object.keys(body).filter((field) => !accepted.has(field));
    if (unknown.length) {
      throw new BadRequestException(
        `unknown fields in iam.tenant.bootstrap-roles body: ${unknown.sort().join(', ')}`,
      );
    }
    const entitlementRevision = this.optionalNumber(body.entitlementRevision);
    if (entitlementRevision === undefined)
      throw new BadRequestException('entitlementRevision is required');
    if (!this.tenantRoles) throw new Error('tenant role bootstrap is not wired into this process');
    return this.tenantRoles.bootstrapRoles({
      tenantId: this.tenant(payload),
      tenantAggregateId: this.requiredString(body.tenantAggregateId, 'tenantAggregateId'),
      planId: this.requiredString(body.planId, 'planId'),
      entitlementRevision,
      entitlementReadCapability:
        typeof body.entitlementReadCapability === 'string'
          ? body.entitlementReadCapability
          : undefined,
    });
  }

  /**
   * `iam.operator-realm.bootstrap` — pack 02. The realm an operator signs in to, the OIDC clients
   * they sign in through, the first operator account (by INVITATION, never by a password this
   * platform mints) and the role carrying `OPERATOR_PERMISSION_IDS` — every `platform.*` key the
   * gateway's platform routes enforce, and no other. Named as the constant rather than spelled out:
   * this line listed `view/create/approve` and stayed that way after the suspension lane added a
   * fourth, so the sentence said the opposite of what shipped. The list is derived from the
   * gateway's registered routes by a test, not maintained by hand here.
   *
   * THE CMD IS A LITERAL, like the three provisioning handlers above. Both a literal and the
   * dotted `IAM_INTERNAL_COMMANDS.x` idiom are resolved by
   * `tools/architecture/generate-architecture-inventory.mjs`, so this command DOES enter the
   * governed catalog and `pnpm run contracts:catalog` is owed as its own commit once this lane
   * merges — deliberately not run inside it, because other lanes are mid-flight in the generated
   * files. What is NOT done is hiding it behind a bare imported constant, which the generator
   * cannot resolve and which is why `iam.demo-access.bootstrap` and both `iam.device-runtime.*`
   * commands are missing from the catalog today: that would keep `contracts:check` green by
   * dropping a live handler out of the very catalog the check exists to keep honest.
   *
   * THE BODY IS A CLOSED SET OF TWO. An unknown field is refused rather than dropped — a caller
   * that sends `realm` or `permissions` believes it is deciding something, and silently ignoring
   * it is the same defect one layer out. The realm stays on the ENVELOPE, where the internal-RPC
   * adapter already cross-checks it, and the service asserts it against `PLATFORM_OPERATOR_REALM`
   * rather than trusting it.
   *
   * `bootstrapAuthorization` IS NOT VALIDATED HERE, only carried. The class-level guard proves the
   * caller is inside the mesh, which every pod in the cell can do; the assertion proves the
   * deployment authority approved THIS realm and THIS address, and it is verified in the service
   * against the configured realm — a value this controller does not read and must not have to.
   * Refusing it here would put the one authorization decision in two places, and the weaker copy
   * would be the one a later handler is written against.
   */
  /**
   * Pack 06 WI-4's purge command for IAM — the one that closes the hole where a deleted customer's
   * realm survives and their people can still authenticate.
   *
   * `this.tenant(payload)` IS THE WHOLE ENVELOPE CONTRACT HERE, and it is what makes the realm come
   * off the envelope the internal-RPC adapter already cross-checks rather than out of a free field.
   * It also runs `authorize`, so an unauthenticated caller is refused before any realm name is read.
   *
   * NO `this.body(payload)`, and the asymmetry with the three `ensure-*` commands above is
   * deliberate rather than an oversight. `TenantPurgeRequest` in `@veyviz/contracts` is a
   * CROSS-SERVICE shape that fourteen owner services answer, and it is flat — `{tenantId, purgeId}`
   * — because that is what every other owner in this platform reads. IAM's `{tenantId, body}`
   * envelope is IAM's own convention and does not extend to a contract it shares. `purgeId` is
   * advisory (an owner may key on it for its own idempotency) and this handler does not need it, so
   * it is not read at all rather than read and ignored.
   *
   * REFUSES RATHER THAN 500s WHEN THE SERVICE IS UNWIRED. The provider is registered
   * unconditionally, so absent means a build that did not register it — and a `TypeError` reaching
   * the caller would classify as an unreadable reply, which is right but says nothing. This says
   * what is wrong.
   */
  @MessagePattern({ cmd: 'iam.tenant.purge' })
  purgeTenant(@Payload() payload: IamCommandEnvelope) {
    const tenantId = this.tenant(payload);
    if (!this.tenantPurge) {
      return { ok: false as const, reason: 'iam_purge_service_not_wired' };
    }
    return this.tenantPurge.purgeTenant(tenantId);
  }

  @MessagePattern({ cmd: 'iam.operator-realm.bootstrap' })
  bootstrapOperatorRealm(@Payload() payload: IamCommandEnvelope) {
    const body = this.body(payload);
    const unknown = Object.keys(body).filter(
      (field) => field !== 'adminEmail' && field !== 'bootstrapAuthorization',
    );
    if (unknown.length) {
      throw new BadRequestException(
        `unsupported fields for iam.operator-realm.bootstrap: ${unknown.sort().join(', ')}`,
      );
    }
    if (!this.operatorRealm) {
      throw new Error('operator realm bootstrap is not wired into this process');
    }
    return this.operatorRealm.bootstrap({
      tenantId: this.tenant(payload),
      adminEmail: this.requiredString(body.adminEmail, 'adminEmail'),
      actorId: this.actor(payload),
      // Relayed as-is, including absent. A missing assertion must refuse with the command's own
      // reason code, not with a 400 about a field shape.
      bootstrapAuthorization:
        typeof body.bootstrapAuthorization === 'string' ? body.bootstrapAuthorization : undefined,
    });
  }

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
    // The tenant is FORWARDED, not required. The catalog is global and the service withholds the
    // operator-reserved keys from anyone who is not the operator realm; using this.tenant() here
    // would turn a missing tenantId into a 400 on a read that has never needed one. Forwarding it
    // makes a missing tenantId resolve to "not the operator realm", which is the safe answer.
    return this.iam.listPermissions(payload.tenantId);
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

  @MessagePattern({ cmd: 'iam.task-roles.resolve.v1' })
  taskRoles(@Payload() payload: IamCommandEnvelope) {
    this.authorizeTaskRoleRead(payload);
    if (!payload.body || typeof payload.body !== 'object') throw new BadRequestException('body is required');
    const body = payload.body, tenantId = this.requiredString(payload.tenantId, 'tenantId');
    const roleIds = this.stringList(body.roleIds);
    if (!roleIds.length || roleIds.length > 16 || !Array.isArray(body.roleIds) || roleIds.length !== body.roleIds.length)
      throw new BadRequestException('INVALID_TASK_ROLE_QUERY');
    if (body.mode !== 'active' && body.mode !== 'membership') throw new BadRequestException('INVALID_TASK_ROLE_QUERY');
    const principalId = body.mode === 'membership' ? this.requiredString(body.principalId, 'principalId') : undefined;
    const cameraId = body.mode === 'membership' ? this.requiredString(body.cameraId, 'cameraId') : undefined;
    return this.iam.resolveTaskRoles({ tenantId, roleIds, principalId, cameraId, sourceIp: this.optionalString(body.sourceIp) });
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
      this.snapshotBinding(body.authorizationContext, tenantId, principalType, principalId, [
        ...requiredPermissions.map((permission) => `permission:${permission}`),
        ...(sourceIp ? [`source-ip:${sourceIp}`] : []),
      ]),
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
        [`permission:${permissionId}`, ...(sourceIp ? [`source-ip:${sourceIp}`] : [])],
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

  @MessagePattern({ cmd: 'iam.command-tower.scope.resolve.v1' })
  async resolveCommandTowerScope(@Payload() raw: unknown, @Ctx() context: TcpContext) {
    const input = commandTowerIamScope.safeParse(raw);
    if (!input.success) throw new BadRequestException('Invalid Command Tower scope request');
    const { tenantId, internalToken, body: { subject, sid, cameras } } = input.data;
    const socket = context?.getSocketRef()?.netSocket;
    const file = process.env.COMMAND_TOWER_LEDGER_IAM_TOKEN_FILE?.trim();
    if (!(socket instanceof TLSSocket) || !socket.encrypted || !file) {
      throw new ForbiddenException('Command Tower scope unavailable');
    }
    let expected: string;
    try {
      expected = readFileSync(file, 'utf8').trim();
    } catch {
      throw new ForbiddenException('Command Tower scope unavailable');
    }
    const digest = (token: string) => createHash('sha256').update(token).digest();
    if (!commandTowerIamToken.safeParse(expected).success || expected === process.env.IAM_INTERNAL_SERVICE_TOKEN?.trim() ||
        !timingSafeEqual(digest(expected), digest(internalToken))) {
      throw new ForbiddenException('Command Tower scope unavailable');
    }

    if (await this.keycloakProvisioner.isEnabledTenantRealm(tenantId) !== true) {
      throw new ForbiddenException('Command Tower scope unavailable');
    }
    if (await this.revocations.isRevoked(tenantId, sid) !== false) return { revoked: true, allowedCameraIds: [] };
    const allowed = await this.iam.resolveAllowedCameraIdsForPermission({
      tenantId, principalType: 'user', principalIds: [subject], permissionId: 'operations.ledger.read', cameras,
    });
    return { revoked: false, allowedCameraIds: cameras.map(camera => camera.cameraId).filter(id => allowed.has(id)) };
  }

  @MessagePattern({ cmd: 'iam.revocations.list' })
  listRevocations(@Payload() payload: IamCommandEnvelope) {
    return this.revocations.list(this.tenant(payload));
  }

  /**
   * Pack 04 WI-2. The realm is the envelope tenant, never a body field — same rule as every
   * command above it, and for the reason `bootstrapTenantRoles` records: an envelope naming
   * tenant A with a body naming tenant B once mutated A and answered OK.
   *
   * Spelled as string literals, like the other 30, because
   * `tools/architecture/generate-architecture-inventory.mjs` resolves a `cmd:` only from a
   * literal or from a dotted member of a `*_INTERNAL_COMMANDS` const in `libs/contracts/src`.
   * A bare imported constant is silently skipped, which is why three IAM commands are ungoverned
   * today.
   */
  @MessagePattern({ cmd: 'iam.users.create' })
  createUser(@Payload() payload: IamCommandEnvelope) {
    const body = this.body(payload);
    return this.keycloak.createUser(this.tenant(payload), {
      email: this.requiredString(body.email, 'email'),
      firstName: this.optionalString(body.firstName),
      lastName: this.optionalString(body.lastName),
      // AN OMITTED `roles` STAYS OMITTED. Turning it into `[]` here was the first half of a defect
      // whose second half was `assignRealmRoles` treating `[]` as "do nothing": between them, this
      // command answered success while leaving privileges nobody had asked for on the account.
      // `undefined` now means "not specified" and `[]` means "converge to no product role", and
      // the internal HTTP route refuses `[]` so only a deliberate RPC caller can ask for it.
      realmRoles: Array.isArray(body.roles) ? this.stringList(body.roles) : undefined,
    });
  }

  /**
   * Creates the account if absent, mails the one-time link, records the invitation. One call
   * rather than two so the saga has one failure mode; `iam.users.create` stays separate for an
   * operator adding a user to an existing tenant.
   *
   * Calling it again on a `pending` invitation is the RESEND, and it REPLACES the previous link
   * rather than adding one. Keycloak's admin API cannot invalidate a link it already mailed, so
   * the resend deletes the account and rebuilds it, which retires every token minted for the old
   * UUID — see `TenantInvitationService`'s header for the measurement that stands behind that.
   */
  @MessagePattern({ cmd: 'iam.users.invite' })
  inviteUser(@Payload() payload: IamCommandEnvelope) {
    const body = this.body(payload);
    if (!this.invitations) throw new Error('invitations are not wired into this process');
    return this.invitations.invite({
      tenantId: this.tenant(payload),
      email: this.requiredString(body.email, 'email'),
      role: this.requiredString(body.role, 'role'),
      createdByOperationId: this.optionalString(body.createdByOperationId),
      actorId: this.optionalString(payload.actorId),
    });
  }

  /** The saga's activation step reads this (`pack-04:80-85`). Tenancy owns the question. */
  @MessagePattern({ cmd: 'iam.users.invitation.get' })
  getInvitation(@Payload() payload: IamCommandEnvelope) {
    const body = this.body(payload);
    if (!this.invitations) throw new Error('invitations are not wired into this process');
    return this.invitations.status(this.tenant(payload), this.requiredString(body.email, 'email'));
  }

  /**
   * Every invitation this realm has, each converged. The operator console's staff list reads it.
   *
   * The realm comes from `this.tenant(payload)` — the envelope — like every other command here, so
   * a caller cannot name one in a body. The gateway pins it to `PLATFORM_OPERATOR_REALM` and this
   * command has no opinion about which realm is being asked for: it is the same listing whether the
   * subject is staff or a customer's administrators, and giving it an opinion would put a second
   * copy of the platform-realm rule in a service that does not enforce it.
   */
  @MessagePattern({ cmd: 'iam.users.invitations.list' })
  listInvitations(@Payload() payload: IamCommandEnvelope) {
    if (!this.invitations) throw new Error('invitations are not wired into this process');
    return this.invitations.list(this.tenant(payload));
  }

  @MessagePattern({ cmd: 'iam.users.invitation.revoke' })
  revokeInvitation(@Payload() payload: IamCommandEnvelope) {
    const body = this.body(payload);
    if (!this.invitations) throw new Error('invitations are not wired into this process');
    return this.invitations.revoke(
      this.tenant(payload),
      this.requiredString(body.email, 'email'),
      this.optionalString(payload.actorId),
    );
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

  @MessagePattern({ cmd: 'iam.staff-labels.read.v1' })
  staffLabels(@Payload() payload: IamCommandEnvelope) {
    this.authorize(payload);
    return this.keycloak.readStaffLabels(this.requiredString(payload.tenantId, 'tenantId'), StaffLabelReadBodySchema.parse(payload.body).ids);
  }

  @MessagePattern({ cmd: 'iam.staff-enabled.read.v1' })
  staffEnabled(@Payload() payload: IamCommandEnvelope) {
    this.authorize(payload);
    const tenantId = this.requiredString(payload.tenantId, 'tenantId');
    const body = StaffEnabledReadBodySchema.parse(payload.body);
    return this.keycloak.readStaffEnabled(tenantId, body.ids);
  }

  @MessagePattern({ cmd: 'iam.users.discover-tenants-by-email' })
  discoverTenantsByUserEmail(@Payload() payload: IamCommandEnvelope) {
    const body = this.body(payload);
    const tenants = Array.isArray(body.tenants)
      ? body.tenants.filter(this.isTenantDiscoveryCandidate)
      : [];
    const email = this.requiredString(body.email, 'email');
    if (body.deadlineAt === undefined) {
      return this.keycloak.discoverTenantsByUserEmail(email, tenants);
    }
    const now = Date.now();
    if (typeof body.deadlineAt !== 'number' || !Number.isSafeInteger(body.deadlineAt) ||
      body.deadlineAt <= now || tenants.length > 50 || tenants.length !== (body.tenants as unknown[])?.length) {
      throw new BadRequestException('invalid discovery deadline or batch');
    }
    return this.keycloak.discoverTenantsByUserEmail(email, tenants, Math.min(body.deadlineAt, now + 5_000));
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

  private authorizeTaskRoleRead(payload: IamCommandEnvelope) {
    const path = process.env.IAM_TASK_ROLE_READER_TOKEN_FILE?.trim();
    let reader = '';
    if (path) {
      try { reader = readFileSync(path, 'utf8').trim(); } catch { /* fail closed; owner token remains valid */ }
    }
    const supplied = payload?.internalToken?.trim() ?? '';
    const digest = (value: string) => createHash('sha256').update(value).digest();
    if (reader && supplied && timingSafeEqual(digest(reader), digest(supplied))) return;
    requireInternalServiceToken(payload);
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
      ...(context.cameraRegistration ? [`camera-registration-agent:${context.cameraRegistration.agentId}`] : []),
      ...(context.zoneCreation ? [`zone-creation-floor:${context.zoneCreation.floorId}`] : []),
      ...(context.siteUpsert === true ? ['site-upsert'] : []),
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
