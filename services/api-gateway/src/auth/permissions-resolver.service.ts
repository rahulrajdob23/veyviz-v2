import { Injectable, Logger } from '@nestjs/common';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout, TimeoutError } from 'rxjs';
import { redactAuditContext } from '../common/audit-redaction';
import { requireOwnerInternalToken } from '../common/owner-internal-token';
import { isExplicitOnlyPermission } from '@veyviz/shared/dist/domain/explicit-permission-policy';
import { tenantCapabilityAccess } from './tenant-capability-access';
import {
  AuthorizationSnapshotCache,
  AuthorizationSnapshotRejectedError,
  IamCircuitBreaker,
  type AuthorizationSessionKind,
  type AuthorizationSnapshotBinding,
  type SignedAuthorizationRevocation,
} from './iam-authorization-cache';
import {
  iamAuthorizationCacheHitTotal,
  iamAuthorizationCacheRejectTotal,
  iamAuthorizationCacheStaleTotal,
  iamAuthorizationCircuitOpenTotal,
  iamAuthorizationDenyTotal,
  iamAuthorizationRetryTotal,
  iamAuthorizationUnavailableTotal,
  observeIamAuthorizationLatency,
} from './iam-authorization.metrics';

type InternalMessage = {
  tenantId: string;
  requestId?: string;
  body: {
    principalType: 'user' | 'client' | 'device';
    principalId: string;
    context?: PermissionResolveContext;
    requiredPermissions?: string[];
    sourceIp?: string;
    authorizationContext?: {
      sessionId: string;
      sessionKind: AuthorizationSessionKind;
      sessionVersion: number;
    };
  };
  internalToken?: string;
};

type PolicyAuditRecordMessage = {
  tenantId: string;
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
  writeSource?: string;
  body: {
    actorId: string;
    action: string;
    decision: 'allow' | 'deny';
    reason?: string;
    context?: Record<string, unknown>;
  };
  internalToken?: string;
};

export type PermissionResolveContext = {
  siteId?: string;
  zoneId?: string;
  cameraId?: string;
  sourceIp?: string;
  cameraRegistration?: { agentId: string };
  zoneCreation?: { floorId: string };
  siteUpsert?: true;
};

export type AuthorizationCacheIdentity = {
  sessionId?: string;
  sessionKind?: AuthorizationSessionKind;
  sessionVersion?: number;
  operation: 'read' | 'mutation' | 'admin';
};

type AllowedCameraResolveMessage = {
  tenantId: string;
  requestId?: string;
  body: {
    principalType: 'user' | 'client' | 'device';
    principalIds: string[];
    permissionId: string;
    sourceIp?: string;
    authorizationContext?: {
      sessionId: string;
      sessionKind: AuthorizationSessionKind;
      sessionVersion: number;
    };
  };
  internalToken?: string;
};

export type AuditRecordInput = {
  tenantId: string;
  actorId: string;
  action: string;
  decision: 'allow' | 'deny';
  reason?: string;
  context?: Record<string, unknown>;
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
  writeSource?: string;
};

type Level = 'info' | 'error';

const DEFAULT_IAM_TRACE_SLOW_MS = 250;
const DEFAULT_IAM_RPC_TIMEOUT_MS = 2_000;
const IAM_RPC_TOTAL_BUDGET_MS = 3_000;
const IAM_RPC_MAX_ATTEMPTS = 2;
const IAM_RPC_RETRY_JITTER_MIN_MS = 25;
const IAM_RPC_RETRY_JITTER_MAX_MS = 75;
const IAM_RPC_ATTEMPT_MAX_MS = 1_400;

export type IamPermissionsUnavailableReason =
  | 'timeout'
  | 'transport'
  | 'malformed_response'
  | 'missing_configuration'
  | 'circuit_open'
  | 'snapshot_rejected';

export class IamPermissionsUnavailableError extends Error {
  readonly code = 'IAM_UNAVAILABLE';

  constructor(
    readonly reason: IamPermissionsUnavailableReason,
    readonly command: string,
  ) {
    super(`IAM permission resolution is unavailable (${reason}).`);
    this.name = 'IamPermissionsUnavailableError';
  }
}

function readIamRetryJitterMs() {
  return (
    IAM_RPC_RETRY_JITTER_MIN_MS +
    Math.floor(
      Math.random() *
        (IAM_RPC_RETRY_JITTER_MAX_MS - IAM_RPC_RETRY_JITTER_MIN_MS + 1),
    )
  );
}

function wait(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

function permissionContextScopes(context?: PermissionResolveContext) {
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
function log(level: Level, event: string, details: Record<string, unknown>) {
  const payload = {
    ts: new Date().toISOString(),
    service: 'api-gateway',
    level,
    event,
    ...details,
  };
  const line = JSON.stringify(payload);
  if (level === 'error') {
    console.error(line);
  } else {
    console.log(line);
  }
}

function elapsedDurationMs(startedAt: bigint) {
  const elapsedNs = Number(process.hrtime.bigint() - startedAt);
  return Number((elapsedNs / 1_000_000).toFixed(3));
}

function readIamTraceSlowMs() {
  const parsed = Number(process.env.IAM_TRACE_SLOW_MS?.trim() ?? '');
  if (Number.isFinite(parsed) && parsed >= 0) {
    return parsed;
  }
  return DEFAULT_IAM_TRACE_SLOW_MS;
}

function readIamRpcTimeoutMs() {
  const parsed = Number(process.env.IAM_RPC_TIMEOUT_MS?.trim() ?? '');
  return Number.isFinite(parsed) && parsed >= 250 && parsed <= 10_000
    ? parsed
    : DEFAULT_IAM_RPC_TIMEOUT_MS;
}

function shouldTrace(durationMs: number) {
  return (
    process.env.IAM_TRACE_VERBOSE === 'true' ||
    durationMs >= readIamTraceSlowMs()
  );
}

@Injectable()
export class PermissionsResolverService {
  private readonly logger = new Logger(PermissionsResolverService.name);
  private readonly iamClient: ClientProxy;
  private readonly policyAuditClient: ClientProxy;
  private readonly authorizationCache = new AuthorizationSnapshotCache();
  private readonly iamCircuitBreaker = new IamCircuitBreaker();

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

  async resolvePermissions(
    tenantId: string,
    principalType: 'user' | 'client' | 'device',
    principalId: string,
    context?: PermissionResolveContext,
    requestId?: string,
    cacheIdentity?: AuthorizationCacheIdentity,
  ): Promise<string[]> {
    if (!tenantId || !principalId) return [];
    const command = 'iam.permissions.resolve';
    const payload: InternalMessage = {
      tenantId,
      requestId,
      body: { principalType, principalId, context },
      internalToken: this.iamToken(command),
    };
    return this.resolveAndTrace(
      command,
      tenantId,
      requestId,
      payload,
      this.authorizationBinding(
        command,
        tenantId,
        principalType,
        principalId,
        permissionContextScopes(context),
        cacheIdentity,
      ),
    ).then(permissions => tenantCapabilityAccess.filterPermissions(tenantId, principalType, permissions));
  }

  async resolveUserPermissions(
    tenantId: string,
    userId: string,
  ): Promise<string[]> {
    return this.resolvePermissions(tenantId, 'user', userId);
  }

  async resolveScopedPermissionsInAnyScope(
    tenantId: string,
    principalType: 'user' | 'client' | 'device',
    principalId: string,
    requiredPermissions: string[],
    sourceIp?: string,
    requestId?: string,
    cacheIdentity?: AuthorizationCacheIdentity,
  ): Promise<string[]> {
    if (!tenantId || !principalId || !requiredPermissions.length) return [];
    const concrete = requiredPermissions.map(permission => permission.trim().toLowerCase()).filter(Boolean);
    const admitted = new Set(
      await tenantCapabilityAccess.filterPermissions(tenantId, principalType, concrete),
    );
    const requested = concrete.filter(permission => admitted.has(permission));
    if (!requested.length) return [];
    const command = 'iam.permissions.resolve_allowed_in_any_scope';
    const payload: InternalMessage = {
      tenantId,
      requestId,
      body: {
        principalType,
        principalId,
        requiredPermissions: requested,
        sourceIp,
      },
      internalToken: this.iamToken(command),
    };
    return this.resolveAndTrace(
      command,
      tenantId,
      requestId,
      payload,
      this.authorizationBinding(
        command,
        tenantId,
        principalType,
        principalId,
        [
          ...requested.map(
            (permission) => `permission:${permission}`,
          ),
          ...(sourceIp ? [`source-ip:${sourceIp}`] : []),
        ],
        cacheIdentity,
      ),
    ).then(permissions => permissions.filter(permission => requested.includes(permission)));
  }

  async hasAnyScopedPermission(
    tenantId: string,
    principalType: 'user' | 'client' | 'device',
    principalId: string,
    requiredPermissions: string[],
    sourceIp?: string,
    requestId?: string,
    cacheIdentity?: AuthorizationCacheIdentity,
  ): Promise<boolean> {
    const allowedPermissions = await this.resolveScopedPermissionsInAnyScope(
      tenantId,
      principalType,
      principalId,
      requiredPermissions,
      sourceIp,
      requestId,
      cacheIdentity,
    );
    return allowedPermissions.length > 0;
  }

  async resolveAllowedCameraIds(
    tenantId: string,
    principalType: 'user' | 'client' | 'device',
    principalIds: string[],
    permissionId: string,
    sourceIp?: string,
    requestId?: string,
    cacheIdentity?: AuthorizationCacheIdentity,
  ): Promise<string[]> {
    const dedupedPrincipalIds = Array.from(
      new Set(
        principalIds
          .map((value) => value?.trim())
          .filter((value): value is string => Boolean(value)),
      ),
    );
    if (!tenantId || !permissionId.trim() || dedupedPrincipalIds.length === 0) {
      return [];
    }
    const available = await tenantCapabilityAccess.filterPermissions(tenantId, principalType, [permissionId]);
    if (!available.includes(permissionId)) return [];
    const command = 'iam.allowed_cameras.resolve';
    const payload: AllowedCameraResolveMessage = {
      tenantId,
      requestId,
      body: {
        principalType,
        principalIds: dedupedPrincipalIds,
        permissionId,
        sourceIp,
      },
      internalToken: this.iamToken(command),
    };
    return this.resolveAndTrace(
      command,
      tenantId,
      requestId,
      payload,
      this.authorizationBinding(
        command,
        tenantId,
        principalType,
        dedupedPrincipalIds.length === 1 ? dedupedPrincipalIds[0] : '',
        [
          `permission:${permissionId}`,
          ...(sourceIp ? [`source-ip:${sourceIp}`] : []),
        ],
        cacheIdentity,
      ),
    );
  }
  async recordAuditEvent(input: AuditRecordInput): Promise<void> {
    const token = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!token || !input.tenantId || !input.actorId || !input.action) {
      return;
    }
    const safeContext = redactAuditContext(input.context);
    const payload: PolicyAuditRecordMessage = {
      tenantId: input.tenantId,
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      writeSource: input.writeSource,
      body: {
        actorId: input.actorId,
        action: input.action,
        decision: input.decision,
        reason: input.reason,
        context: safeContext,
      },
      internalToken: token,
    };

    try {
      await firstValueFrom(
        this.policyAuditClient
          .send({ cmd: 'policy-audit.record' }, payload)
          .pipe(timeout(readIamRpcTimeoutMs())),
      );
    } catch (error) {
      // Still non-blocking: an unreachable audit owner must not refuse a request
      // the operator is entitled to make. But this used to swallow the failure
      // outright, so policy-audit could be down for days while every access
      // decision went unrecorded and no signal anywhere said the audit trail had
      // a hole in it. The trail is a compliance surface; losing it silently is
      // the failure, not losing it.
      this.logger.warn(
        JSON.stringify({
          event: 'policy_audit_record_dropped',
          action: input.action,
          decision: input.decision,
          reason: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  private iamToken(command: string) {
    try {
      return requireOwnerInternalToken(
        'IAM',
        'IAM_INTERNAL_SERVICE_TOKEN',
        'IAM_INTERNAL_SERVICE_TOKEN_FILE',
      );
    } catch {
      iamAuthorizationUnavailableTotal.inc({
        command,
        reason: 'missing_configuration',
      });
      throw new IamPermissionsUnavailableError(
        'missing_configuration',
        command,
      );
    }
  }

  async recordPolicyDecision(input: AuditRecordInput): Promise<void> {
    await this.recordAuditEvent(input);
  }

  setAuthorizationRevocationStreamHealthy(healthy: boolean) {
    this.authorizationCache.setRevocationStreamHealthy(healthy);
  }

  applySignedAuthorizationRevocation(
    event: SignedAuthorizationRevocation | unknown,
  ) {
    const accepted = this.authorizationCache.applySignedRevocation(event);
    if (!accepted && this.authorizationCache.isEnabled()) {
      this.authorizationCache.setRevocationStreamHealthy(false);
      iamAuthorizationCacheRejectTotal.inc({
        command: 'iam.revocation.stream',
        reason: 'revocation_signature_invalid',
      });
    }
    return accepted;
  }

  private authorizationBinding(
    command: string,
    tenantId: string,
    principalType: 'user' | 'client' | 'device',
    principalId: string,
    scopes: string[],
    identity?: AuthorizationCacheIdentity,
  ): AuthorizationSnapshotBinding {
    const cacheableRead = identity?.operation === 'read' && !scopes.some(scope =>
      scope.startsWith('permission:') && isExplicitOnlyPermission(scope.slice('permission:'.length)));
    return {
      command,
      tenantId,
      principalType,
      principalId,
      sessionId: cacheableRead ? identity.sessionId : undefined,
      sessionKind: cacheableRead ? identity.sessionKind : undefined,
      sessionVersion: cacheableRead ? identity.sessionVersion : undefined,
      scopes,
    };
  }

  private async resolveAndTrace(
    command: string,
    tenantId: string,
    requestId: string | undefined,
    payload: InternalMessage | AllowedCameraResolveMessage,
    binding: AuthorizationSnapshotBinding,
  ) {
    const startedAt = process.hrtime.bigint();
    if (
      binding.sessionId &&
      binding.sessionKind &&
      Number.isSafeInteger(binding.sessionVersion)
    ) {
      payload.body.authorizationContext = {
        sessionId: binding.sessionId,
        sessionKind: binding.sessionKind,
        sessionVersion: binding.sessionVersion as number,
      };
    }
    try {
      const result = await this.resolveIamStringList(
        command,
        payload,
        binding,
        startedAt,
      );
      this.traceIamRpc(command, tenantId, requestId, startedAt);
      return result;
    } catch (error) {
      this.traceIamRpc(command, tenantId, requestId, startedAt, error);
      throw error;
    }
  }

  private async resolveIamStringList(
    command: string,
    payload: InternalMessage | AllowedCameraResolveMessage,
    binding: AuthorizationSnapshotBinding,
    startedAt: bigint,
  ): Promise<string[]> {
    const cacheEligible =
      this.authorizationCache.isEnabled() &&
      // Topology reassignment is not part of the IAM revocation stream.
      command !== 'iam.allowed_cameras.resolve' &&
      !binding.scopes.some((scope) => /^(site|zone|camera|zone-creation-floor):/.test(scope)) &&
      Boolean(binding.sessionId) &&
      Boolean(binding.sessionKind) &&
      Number.isSafeInteger(binding.sessionVersion);
    if (cacheEligible) {
      const fresh = this.authorizationCache.lookup(binding);
      if (fresh.status === 'hit') {
        iamAuthorizationCacheHitTotal.inc({ command });
        this.recordAuthorizationOutcome(
          command,
          fresh.permissions.filter(permission => !isExplicitOnlyPermission(permission)),
          'cache_hit',
          startedAt,
        );
        return fresh.permissions.filter(permission => !isExplicitOnlyPermission(permission));
      }
      if (fresh.status === 'reject') {
        iamAuthorizationCacheRejectTotal.inc({
          command,
          reason: fresh.reason,
        });
      }
    }

    if (!this.iamCircuitBreaker.canRequest()) {
      iamAuthorizationCircuitOpenTotal.inc({ command });
      if (cacheEligible) {
        const stale = this.authorizationCache.lookup(binding, true);
        if (stale.status === 'stale') {
          iamAuthorizationCacheStaleTotal.inc({ command });
          this.recordAuthorizationOutcome(
            command,
            stale.permissions.filter(permission => !isExplicitOnlyPermission(permission)),
            'cache_stale',
            startedAt,
          );
          return stale.permissions.filter(permission => !isExplicitOnlyPermission(permission));
        }
      }
      const error = new IamPermissionsUnavailableError('circuit_open', command);
      this.recordUnavailable(command, error, startedAt);
      throw error;
    }

    let lastError: IamPermissionsUnavailableError | undefined;
    for (let attempt = 0; attempt < IAM_RPC_MAX_ATTEMPTS; attempt += 1) {
      const remainingBudgetMs = Math.floor(
        IAM_RPC_TOTAL_BUDGET_MS - elapsedDurationMs(startedAt),
      );
      if (remainingBudgetMs <= 0) break;
      const attemptTimeoutMs = Math.max(
        1,
        Math.min(
          readIamRpcTimeoutMs(),
          IAM_RPC_ATTEMPT_MAX_MS,
          remainingBudgetMs,
        ),
      );

      try {
        const response = (await firstValueFrom(
          this.iamClient
            .send({ cmd: command }, payload)
            .pipe(timeout(attemptTimeoutMs)),
        )) as { data?: unknown; authorizationSnapshot?: unknown };
        const list = cacheEligible
          ? this.authorizationCache.verifyAndStore(response, binding)
          : this.parseIamStringList(command, response);
        this.iamCircuitBreaker.recordSuccess();
        this.recordAuthorizationOutcome(
          command,
          list,
          list.length ? 'allow' : 'deny',
          startedAt,
        );
        // A general read snapshot may contain old sensitive grants. Its normal read permissions
        // remain cacheable; explicit actions are usable only through an uncached current owner call.
        return cacheEligible ? list.filter(permission => !isExplicitOnlyPermission(permission)) : list;
      } catch (error) {
        if (error instanceof AuthorizationSnapshotRejectedError) {
          // A rejected owner snapshot invalidates any older entry for the
          // same authorization binding. It must never become a stale allow
          // after the circuit opens.
          this.authorizationCache.evict(binding);
          iamAuthorizationCacheRejectTotal.inc({
            command,
            reason: error.reason,
          });
          lastError = new IamPermissionsUnavailableError(
            'snapshot_rejected',
            command,
          );
        } else {
          lastError = this.toIamUnavailableError(command, error);
        }
        if (attempt + 1 >= IAM_RPC_MAX_ATTEMPTS) break;

        iamAuthorizationRetryTotal.inc({ command });
        const remainingAfterAttemptMs = Math.floor(
          IAM_RPC_TOTAL_BUDGET_MS - elapsedDurationMs(startedAt),
        );
        if (remainingAfterAttemptMs <= 1) break;
        await wait(
          Math.min(readIamRetryJitterMs(), remainingAfterAttemptMs - 1),
        );
      }
    }

    this.iamCircuitBreaker.recordFailure();
    if (cacheEligible && lastError?.reason !== 'snapshot_rejected') {
      const stale = this.authorizationCache.lookup(binding, true);
      if (stale.status === 'stale') {
        iamAuthorizationCacheStaleTotal.inc({ command });
        this.recordAuthorizationOutcome(
          command,
          stale.permissions.filter(permission => !isExplicitOnlyPermission(permission)),
          'cache_stale',
          startedAt,
        );
        return stale.permissions.filter(permission => !isExplicitOnlyPermission(permission));
      }
    }
    const unavailable =
      lastError ?? new IamPermissionsUnavailableError('timeout', command);
    this.recordUnavailable(command, unavailable, startedAt);
    throw unavailable;
  }

  private recordAuthorizationOutcome(
    command: string,
    permissions: string[],
    outcome: 'allow' | 'deny' | 'cache_hit' | 'cache_stale',
    startedAt: bigint,
  ) {
    if (permissions.length === 0) {
      iamAuthorizationDenyTotal.inc({ command });
    }
    observeIamAuthorizationLatency(
      command,
      outcome,
      elapsedDurationMs(startedAt),
    );
  }

  private recordUnavailable(
    command: string,
    error: IamPermissionsUnavailableError,
    startedAt: bigint,
  ) {
    iamAuthorizationUnavailableTotal.inc({
      command,
      reason: error.reason,
    });
    observeIamAuthorizationLatency(
      command,
      'unavailable',
      elapsedDurationMs(startedAt),
    );
  }

  private parseIamStringList(
    command: string,
    response: { data?: unknown } | null | undefined,
  ): string[] {
    if (
      !response ||
      !Array.isArray(response.data) ||
      !response.data.every((item) => typeof item === 'string')
    ) {
      throw new IamPermissionsUnavailableError('malformed_response', command);
    }
    return response.data;
  }

  private toIamUnavailableError(
    command: string,
    error: unknown,
  ): IamPermissionsUnavailableError {
    if (error instanceof IamPermissionsUnavailableError) return error;
    if (
      error instanceof TimeoutError ||
      (error instanceof Error && error.name === 'TimeoutError')
    ) {
      return new IamPermissionsUnavailableError('timeout', command);
    }
    return new IamPermissionsUnavailableError('transport', command);
  }
  private traceIamRpc(
    command: string,
    tenantId: string,
    requestId: string | undefined,
    startedAt: bigint,
    error?: unknown,
  ) {
    const durationMs = elapsedDurationMs(startedAt);
    if (!error && !shouldTrace(durationMs)) {
      return;
    }

    log(
      error ? 'error' : 'info',
      error ? 'internal_rpc_error' : 'internal_rpc_complete',
      {
        requestId,
        tenantId,
        targetService: 'iam-service',
        command,
        durationMs,
        message: error instanceof Error ? error.message : undefined,
      },
    );
  }
}
