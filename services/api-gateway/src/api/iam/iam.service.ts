import { StaffLabelReadBodySchema } from '@veyviz/contracts/dist/staff-label-read-v1';
import { STAFF_GROUP_COMMANDS } from '@veyviz/contracts/dist/staff-group-v1';
import {StaffEnabledReadBodySchema} from '@veyviz/contracts/dist/staff-follow-up-v1';
import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout } from 'rxjs';
import {
  IAM_DEMO_ACCESS_BOOTSTRAP_COMMAND,
  type IamDemoAccessBootstrapInput,
} from '@veyviz/contracts';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { asRpcBody } from '../../common/internal-payload';
import { requireOwnerInternalToken } from '../../common/owner-internal-token';

type IamCommandMessage = {
  internalToken?: string;
  tenantId?: string;
  actorId?: string;
  id?: string;
  requestId?: string;
  query?: Record<string, unknown>;
  body?: Record<string, unknown>;
  actionPrefixes?: string[];
  principalType?: 'user';
  authorizationContext?: StaffGroupActor['authorizationContext'];
  sourceIp?: string;
};

type StaffGroupCommand = (typeof STAFF_GROUP_COMMANDS)['list' | 'read' | 'upsert' | 'archive'];
type StaffGroupActor = {
  tenantId: string;
  actorId: string;
  principalType: 'user';
  authorizationContext: { sessionId: string; sessionKind: 'sid' | 'jti'; sessionVersion: number };
  sourceIp?: string;
};

type UserDisplayNameHints = {
  email?: string;
  preferredUsername?: string;
  username?: string;
  name?: string;
  givenName?: string;
  familyName?: string;
};

/**
 * One realm the IAM owner is asked to check an email against. Exported because
 * `MobileAuthService` builds this list and hands it straight to
 * `discoverTenantsByEmail`; it previously kept a second, separate declaration.
 */
export type TenantDiscoveryCandidate = { realm: string; displayName: string };

@Injectable()
export class IamService {
  private readonly iamClient: ClientProxy;
  private readonly policyAuditClient: ClientProxy;

  constructor() {
    this.iamClient = createInternalTcpClient({
      hostEnvKeys: ['IAM_SERVICE_HOST', 'IAM_HOST'],
      portEnvKeys: ['IAM_SERVICE_PORT', 'IAM_PORT'],
      defaultHost: 'iam-service',
      defaultPort: 7013,
    });
    this.policyAuditClient = createInternalTcpClient({
      hostEnvKeys: ['POLICY_AUDIT_SERVICE_HOST', 'POLICY_AUDIT_HOST'],
      portEnvKeys: ['POLICY_AUDIT_SERVICE_PORT', 'POLICY_AUDIT_PORT'],
      defaultHost: 'policy-audit-service',
      defaultPort: 7001,
    });
  }

  bootstrapDemoAccess(input: IamDemoAccessBootstrapInput) {
    return this.sendIam(IAM_DEMO_ACCESS_BOOTSTRAP_COMMAND, {
      tenantId: input.tenantId,
      actorId: input.actorId,
      body: asRpcBody(input),
    });
  }

  listRoles(tenantId: string) {
    return this.sendIam('iam.roles.list', { tenantId });
  }

  staffGroups(cmd: StaffGroupCommand, actor: StaffGroupActor, body: Record<string, unknown>) {
    return this.sendIam(cmd, { ...actor, body });
  }

  readStaffLabels(tenantId: string, ids: string[]) {
    return this.sendIam('iam.staff-labels.read.v1', { tenantId, body: StaffLabelReadBodySchema.parse({ ids }) });
  }

  readStaffEnabled(tenantId:string,ids:string[]){
    const body=StaffEnabledReadBodySchema.parse({ids});
    return this.sendIam('iam.staff-enabled.read.v1',{tenantId,body});
  }

  resolveTaskRoles(tenantId: string, body: { mode: 'active' | 'membership'; roleIds: string[]; principalId?: string; cameraId?: string; sourceIp?: string }) {
    return this.sendIam<{ activeRoleIds: string[]; matchedRoleIds?: string[] }>('iam.task-roles.resolve.v1', { tenantId, body });
  }

  upsertRole(
    tenantId: string,
    body: Record<string, unknown>,
    actorId?: string,
    roleId?: string,
  ) {
    return this.sendIam('iam.roles.upsert', {
      tenantId,
      actorId,
      id: roleId,
      body,
    });
  }

  deleteRole(tenantId: string, roleId: string, actorId?: string) {
    return this.sendIam('iam.roles.delete', { tenantId, actorId, id: roleId });
  }

  migrateLegacyRolePermissions(tenantId: string, actorId?: string) {
    return this.sendIam('iam.roles.migrate-legacy-permissions', {
      tenantId,
      actorId,
    });
  }

  seedBuiltInRoles(tenantId: string, actorId?: string, requestId?: string) {
    return this.sendIam('iam.roles.seed-built-in', {
      tenantId,
      actorId,
      requestId,
    });
  }

  listPermissions(tenantId?: string) {
    return this.sendIam('iam.permissions.list', { tenantId });
  }

  upsertPermission(
    tenantId: string,
    actorId: string,
    body: Record<string, unknown>,
  ) {
    return this.sendIam('iam.permissions.upsert', { tenantId, actorId, body });
  }

  async deletePermission(
    tenantId: string,
    actorId: string,
    permissionId: string,
  ) {
    const response = await this.sendIam<{
      key?: string;
      deleted?: boolean;
      notFound?: boolean;
    }>('iam.permissions.delete', { tenantId, actorId, id: permissionId });
    if (response?.notFound || response?.deleted === false) {
      throw new NotFoundException(
        `permission ${response?.key ?? permissionId} not found`,
      );
    }
    return response;
  }

  listBindings(tenantId: string) {
    return this.sendIam('iam.bindings.list', { tenantId });
  }

  upsertBinding(
    tenantId: string,
    body: Record<string, unknown>,
    actorId?: string,
    bindingId?: string,
  ) {
    return this.sendIam('iam.bindings.upsert', {
      tenantId,
      actorId,
      id: bindingId,
      body,
    });
  }

  deleteBinding(tenantId: string, bindingId: string, actorId?: string) {
    return this.sendIam('iam.bindings.delete', {
      tenantId,
      actorId,
      id: bindingId,
    });
  }

  listRevocations(tenantId: string) {
    return this.sendIam('iam.revocations.list', { tenantId });
  }

  createRevocation(
    tenantId: string,
    body: Record<string, unknown>,
    actorId?: string,
  ) {
    return this.sendIam('iam.revocations.create', { tenantId, actorId, body });
  }

  listCameraStreamPolicyAudit(tenantId: string, cameraId: string) {
    return this.sendPolicyAudit('policy-audit.list-by-actions', {
      tenantId,
      query: { limit: 50 },
      actionPrefixes: [
        `camera.stream-policy.${createHash('sha256').update(cameraId).digest('hex')}.`,
      ],
    });
  }

  recordCameraStreamPolicyAudit(
    tenantId: string,
    cameraId: string,
    actorId: string,
    outcome: 'requested' | 'saved',
    policy: Record<string, unknown>,
  ) {
    return this.sendPolicyAudit('policy-audit.record', {
      tenantId,
      body: {
        actorId,
        action: `camera.stream-policy.${createHash('sha256').update(cameraId).digest('hex')}.${outcome}`,
        decision: 'allow',
        reason: outcome,
        context: { cameraId, ...policy },
      },
    });
  }

  listAudit(tenantId: string, limit?: number) {
    return this.sendPolicyAudit('policy-audit.list', {
      tenantId,
      query: { limit },
    });
  }

  listSessionHistory(tenantId: string, actorId?: string, limit?: number) {
    return this.sendPolicyAudit('policy-audit.list-by-actions', {
      tenantId,
      actorId,
      query: { limit },
      actionPrefixes: [
        'auth.',
        'iam.session.',
        'iam.revocations.',
        'auth.service_client_mtls.',
        'device.mtls.',
      ],
    });
  }

  listUserPrincipals(tenantId: string, query?: string, limit?: number) {
    return this.sendIam('iam.users.list', { tenantId, body: { query, limit } });
  }

  discoverTenantsByUserEmail(
    email: string,
    tenants: TenantDiscoveryCandidate[],
    deadlineAt?: number,
  ) {
    if (deadlineAt === undefined) {
      return this.sendIam('iam.users.discover-tenants-by-email', { body: { email, tenants } });
    }
    const remaining = Math.min(5_000, deadlineAt - Date.now());
    if (!Number.isSafeInteger(deadlineAt) || remaining <= 0 || tenants.length > 50) {
      return Promise.reject(new ServiceUnavailableException('mobile tenant discovery unavailable'));
    }
    const payload = this.withInternalToken({ body: { email, tenants, deadlineAt } },
      requireOwnerInternalToken('IAM', 'IAM_INTERNAL_SERVICE_TOKEN', 'IAM_INTERNAL_SERVICE_TOKEN_FILE'));
    // The Observable includes connect as well as the reply; other IAM calls keep their policy.
    return firstValueFrom(this.iamClient.send({ cmd: 'iam.users.discover-tenants-by-email' }, payload)
      .pipe(timeout({ first: remaining }))).catch((error) => this.mapRpcError(error));
  }

  async resolveUserDisplayName(
    tenantId: string,
    userId?: string,
    hints: UserDisplayNameHints = {},
  ): Promise<string | undefined> {
    const response = await this.sendIam<{ displayName?: string }>(
      'iam.users.display-name.resolve',
      { tenantId, body: { userId, hints } },
    );
    return response?.displayName;
  }

  listUserSessions(tenantId: string, userId: string) {
    return this.sendIam('iam.user-sessions.list', {
      tenantId,
      body: { userId },
    });
  }

  logoutOwnSessions(
    tenantId: string,
    userId: string,
    mode: 'session' | 'others' | 'all',
    sessionId?: string,
  ) {
    return this.sendIam<Record<string, unknown>>(
      'iam.user-sessions.logout-own',
      {
        tenantId,
        body: { userId, mode, sessionId },
      },
    );
  }

  logoutUserSessions(tenantId: string, userId: string) {
    return this.sendIam('iam.user-sessions.logout', {
      tenantId,
      body: { userId },
    });
  }

  logoutAllSessions(tenantId: string) {
    return this.sendIam('iam.user-sessions.logout-all', { tenantId });
  }

  /**
   * Pack 04 WI-2. The tenant travels in the envelope, never in the body — the IAM owner takes
   * the realm from `tenantId` and refuses a body that names one.
   */
  createTenantUser(tenantId: string, body: Record<string, unknown>) {
    return this.sendIam('iam.users.create', { tenantId, body });
  }

  inviteTenantUser(
    tenantId: string,
    body: Record<string, unknown>,
    actorId?: string,
  ) {
    return this.sendIam('iam.users.invite', { tenantId, actorId, body });
  }

  /**
   * Every invitation in one realm, each converged by the owner before it answers.
   *
   * The realm travels in the envelope, never in a body — the same rule `createTenantUser` above
   * states, and the one thing the operator-staff route must not get wrong.
   */
  listTenantInvitations(tenantId: string) {
    return this.sendIam('iam.users.invitations.list', { tenantId });
  }

  getTenantInvitation(tenantId: string, email: string) {
    return this.sendIam('iam.users.invitation.get', {
      tenantId,
      body: { email },
    });
  }

  revokeTenantInvitation(tenantId: string, email: string, actorId?: string) {
    return this.sendIam('iam.users.invitation.revoke', {
      tenantId,
      actorId,
      body: { email },
    });
  }

  disableUser(tenantId: string, userId: string) {
    return this.sendIam('iam.users.disable', { tenantId, body: { userId } });
  }

  deleteUser(tenantId: string, userId: string) {
    return this.sendIam('iam.users.delete', { tenantId, body: { userId } });
  }

  private withInternalToken(
    payload: IamCommandMessage,
    internalToken: string,
  ): IamCommandMessage {
    return { ...payload, internalToken };
  }

  private sendIam<TResponse = unknown>(
    cmd: string,
    payload: IamCommandMessage,
  ) {
    return this.send<TResponse>(
      this.iamClient,
      cmd,
      payload,
      requireOwnerInternalToken(
        'IAM',
        'IAM_INTERNAL_SERVICE_TOKEN',
        'IAM_INTERNAL_SERVICE_TOKEN_FILE',
      ),
    );
  }

  private sendPolicyAudit<TResponse = unknown>(
    cmd: string,
    payload: IamCommandMessage,
  ) {
    return this.send<TResponse>(
      this.policyAuditClient,
      cmd,
      payload,
      requireOwnerInternalToken(
        'Policy Audit',
        'INTERNAL_SERVICE_TOKEN',
        'INTERNAL_SERVICE_TOKEN_FILE',
      ),
    );
  }

  private async send<TResponse>(
    client: ClientProxy,
    cmd: string,
    payload: IamCommandMessage,
    token: string,
  ): Promise<TResponse> {
    try {
      return await firstValueFrom(
        client.send({ cmd }, this.withInternalToken(payload, token)),
      );
    } catch (error) {
      this.mapRpcError(error, cmd);
    }
  }

  private mapRpcError(error: unknown, cmd?: string): never {
    const statusCode = this.extractRpcStatusCode(error);
    const message = this.extractRpcErrorMessage(error);
    if (statusCode === 400)
      throw new BadRequestException(message ?? 'invalid request');
    if (statusCode === 401)
      throw new UnauthorizedException(message ?? 'unauthorized');
    if (statusCode === 403)
      throw new ForbiddenException(message ?? 'forbidden');
    if (statusCode === 404) throw new NotFoundException(message ?? 'not found');
    if (cmd?.startsWith('iam.staff-groups.')) {
      if (statusCode === 409) throw new ConflictException(message ?? 'staff group conflict');
      if (statusCode === 503) throw new ServiceUnavailableException(message ?? 'staff groups unavailable');
    }
    if (
      message &&
      /(unknown canonical permission|unknown permission|invalid|required|unsupported|must be|not found)/i.test(
        message,
      )
    ) {
      throw new BadRequestException(message);
    }
    if (error instanceof Error) throw error;
    throw new Error(message ?? 'internal service call failed');
  }

  private extractRpcStatusCode(error: unknown): number | undefined {
    if (!error || typeof error !== 'object') return undefined;
    const row = error as {
      status?: unknown;
      statusCode?: unknown;
      response?: { statusCode?: unknown };
    };
    if (typeof row.status === 'number') return row.status;
    if (typeof row.statusCode === 'number') return row.statusCode;
    return typeof row.response?.statusCode === 'number'
      ? row.response.statusCode
      : undefined;
  }

  private extractRpcErrorMessage(error: unknown): string | undefined {
    if (!error || typeof error !== 'object') return undefined;
    const row = error as {
      message?: unknown;
      response?: { message?: unknown; error?: unknown };
    };
    for (const candidate of [
      row.message,
      row.response?.message,
      row.response?.error,
    ]) {
      if (typeof candidate === 'string' && candidate.trim())
        return candidate.trim();
      if (Array.isArray(candidate)) {
        const joined = candidate
          .filter((item) => typeof item === 'string')
          .join(', ');
        if (joined) return joined;
      }
      if (candidate && typeof candidate === 'object') {
        const nested = (candidate as { message?: unknown }).message;
        if (typeof nested === 'string' && nested.trim()) return nested.trim();
      }
    }
    try {
      const serialized = JSON.stringify(error);
      return serialized && serialized !== '{}' ? serialized : undefined;
    } catch {
      return undefined;
    }
  }
}
