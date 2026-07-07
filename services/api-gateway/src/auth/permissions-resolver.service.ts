import { Injectable } from '@nestjs/common';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import {
  ClientProxy,
  ClientProxyFactory,
  Transport,
} from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { redactAuditContext } from '../common/audit-redaction';

type InternalMessage = {
  tenantId: string;
  requestId?: string;
  body: {
    principalType: 'user' | 'client' | 'device';
    principalId: string;
    context?: PermissionResolveContext;
    requiredPermissions?: string[];
    sourceIp?: string;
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
};

type AllowedCameraResolveMessage = {
  tenantId: string;
  requestId?: string;
  body: {
    principalType: 'user' | 'client' | 'device';
    principalIds: string[];
    permissionId: string;
    sourceIp?: string;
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

function shouldTrace(durationMs: number) {
  return process.env.IAM_TRACE_VERBOSE === 'true' || durationMs >= readIamTraceSlowMs();
}

@Injectable()
export class PermissionsResolverService {
  private readonly topologyClient: ClientProxy;

  constructor() {
    this.topologyClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
    });
  }

  async resolvePermissions(
    tenantId: string,
    principalType: 'user' | 'client' | 'device',
    principalId: string,
    context?: PermissionResolveContext,
    requestId?: string,
  ): Promise<string[]> {
    const token = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!token || !tenantId || !principalId) {
      return [];
    }
    const payload: InternalMessage = {
      tenantId,
      requestId,
      body: {
        principalType,
        principalId,
        context,
      },
      internalToken: token,
    };
    const startedAt = process.hrtime.bigint();

    try {
      const response = (await firstValueFrom(
        this.topologyClient.send({ cmd: 'iam.permissions.resolve' }, payload),
      )) as { data?: unknown };
      this.traceTopologyRpc(
        'iam.permissions.resolve',
        tenantId,
        requestId,
        startedAt,
      );
      const list = Array.isArray(response?.data) ? response.data : [];
      return list.filter((item): item is string => typeof item === 'string');
    } catch (error) {
      this.traceTopologyRpc(
        'iam.permissions.resolve',
        tenantId,
        requestId,
        startedAt,
        error,
      );
      return [];
    }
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
  ): Promise<string[]> {
    const token = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!token || !tenantId || !principalId || !requiredPermissions.length) {
      return [];
    }
    const payload: InternalMessage = {
      tenantId,
      requestId,
      body: {
        principalType,
        principalId,
        requiredPermissions,
        sourceIp,
      },
      internalToken: token,
    };
    const startedAt = process.hrtime.bigint();

    try {
      const response = (await firstValueFrom(
        this.topologyClient.send(
          { cmd: 'iam.permissions.resolve_allowed_in_any_scope' },
          payload,
        ),
      )) as { data?: unknown };
      this.traceTopologyRpc(
        'iam.permissions.resolve_allowed_in_any_scope',
        tenantId,
        requestId,
        startedAt,
      );
      const list = Array.isArray(response?.data) ? response.data : [];
      return list.filter((item): item is string => typeof item === 'string');
    } catch (error) {
      this.traceTopologyRpc(
        'iam.permissions.resolve_allowed_in_any_scope',
        tenantId,
        requestId,
        startedAt,
        error,
      );
      return [];
    }
  }

  async hasAnyScopedPermission(
    tenantId: string,
    principalType: 'user' | 'client' | 'device',
    principalId: string,
    requiredPermissions: string[],
    sourceIp?: string,
    requestId?: string,
  ): Promise<boolean> {
    const allowedPermissions = await this.resolveScopedPermissionsInAnyScope(
      tenantId,
      principalType,
      principalId,
      requiredPermissions,
      sourceIp,
      requestId,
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
  ): Promise<string[]> {
    const token = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    const dedupedPrincipalIds = Array.from(
      new Set(
        principalIds
          .map((value) => value?.trim())
          .filter((value): value is string => Boolean(value)),
      ),
    );
    if (
      !token ||
      !tenantId ||
      !permissionId.trim() ||
      dedupedPrincipalIds.length === 0
    ) {
      return [];
    }
    const payload: AllowedCameraResolveMessage = {
      tenantId,
      requestId,
      body: {
        principalType,
        principalIds: dedupedPrincipalIds,
        permissionId,
        sourceIp,
      },
      internalToken: token,
    };
    const startedAt = process.hrtime.bigint();

    try {
      const response = (await firstValueFrom(
        this.topologyClient.send(
          { cmd: 'iam.allowed_cameras.resolve' },
          payload,
        ),
      )) as { data?: unknown };
      this.traceTopologyRpc(
        'iam.allowed_cameras.resolve',
        tenantId,
        requestId,
        startedAt,
      );
      const list = Array.isArray(response?.data) ? response.data : [];
      return list.filter((item): item is string => typeof item === 'string');
    } catch (error) {
      this.traceTopologyRpc(
        'iam.allowed_cameras.resolve',
        tenantId,
        requestId,
        startedAt,
        error,
      );
      return [];
    }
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
        this.topologyClient.send({ cmd: 'iam.audit.record' }, payload),
      );
    } catch {
      // do not block authorization on audit transport failures
    }
  }

  async recordPolicyDecision(input: AuditRecordInput): Promise<void> {
    await this.recordAuditEvent(input);
  }

  private traceTopologyRpc(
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
        targetService: 'topology-service',
        command,
        durationMs,
        message: error instanceof Error ? error.message : undefined,
      },
    );
  }
}
