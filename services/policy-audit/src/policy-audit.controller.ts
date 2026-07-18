import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { requireInternalServiceToken, type InternalMessage } from './internal-auth';
import { PolicyAuditRuntimeService } from './policy-audit-runtime.service';

type PolicyAuditMessage = InternalMessage & {
  body?: Record<string, unknown>;
  query?: Record<string, unknown>;
  actionPrefix?: string;
  actionPrefixes?: string[];
  actorId?: string;
  sourceIp?: string;
  userAgent?: string;
  writeSource?: string;
};

@Controller()
export class PolicyAuditController {
  constructor(private readonly policyAudit: PolicyAuditRuntimeService) {}

  @MessagePattern({ cmd: 'policy-audit.record' })
  async record(@Payload() payload: PolicyAuditMessage) {
    requireInternalServiceToken(payload);
    const body = payload.body ?? {};
    return this.policyAudit.record({
      tenantId: requireString(payload.tenantId, 'tenantId'),
      actorId: requireString(body.actorId, 'actorId'),
      action: requireString(body.action, 'action'),
      decision: requireDecision(body.decision),
      reason: optionalString(body.reason),
      context:
        body.context && typeof body.context === 'object'
          ? (body.context as Record<string, unknown>)
          : undefined,
      requestId: optionalString(payload.requestId),
      sourceIp: optionalString(payload.sourceIp),
      userAgent: optionalString(payload.userAgent),
      writeSource: optionalString(payload.writeSource),
    });
  }

  @MessagePattern({ cmd: 'iam.audit.record' })
  recordLegacy(@Payload() payload: PolicyAuditMessage) {
    return this.record(payload);
  }

  @MessagePattern({ cmd: 'policy-audit.list' })
  list(@Payload() payload: PolicyAuditMessage) {
    requireInternalServiceToken(payload);
    return this.policyAudit.list({
      tenantId: requireString(payload.tenantId, 'tenantId'),
      limit: readLimit(payload),
    });
  }

  @MessagePattern({ cmd: 'iam.audit.list' })
  listLegacy(@Payload() payload: PolicyAuditMessage) {
    return this.list(payload);
  }

  @MessagePattern({ cmd: 'policy-audit.list-by-action' })
  listByAction(@Payload() payload: PolicyAuditMessage) {
    requireInternalServiceToken(payload);
    return this.policyAudit.listByAction({
      tenantId: requireString(payload.tenantId, 'tenantId'),
      actionPrefix: requireString(payload.actionPrefix, 'actionPrefix'),
      limit: readLimit(payload),
    });
  }

  @MessagePattern({ cmd: 'policy-audit.list-by-actions' })
  listByActions(@Payload() payload: PolicyAuditMessage) {
    requireInternalServiceToken(payload);
    return this.policyAudit.listByActions({
      tenantId: requireString(payload.tenantId, 'tenantId'),
      actionPrefixes: payload.actionPrefixes ?? [],
      limit: readLimit(payload),
      actorId: optionalString(payload.actorId),
    });
  }

  @MessagePattern({ cmd: 'policy-audit.verify-chain' })
  verifyChain(@Payload() payload: PolicyAuditMessage) {
    requireInternalServiceToken(payload);
    return this.policyAudit.verifyChain({
      tenantId: requireString(payload.tenantId, 'tenantId'),
    });
  }
}

function requireString(value: unknown, field: string) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${field} is required`);
  }
  return value.trim();
}

function optionalString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function requireDecision(value: unknown): 'allow' | 'deny' {
  if (value !== 'allow' && value !== 'deny') {
    throw new Error('decision must be allow|deny');
  }
  return value;
}

function readLimit(payload: PolicyAuditMessage) {
  const limit = payload.query?.limit;
  if (typeof limit === 'number') return limit;
  if (typeof limit === 'string') {
    const parsed = Number(limit);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}
