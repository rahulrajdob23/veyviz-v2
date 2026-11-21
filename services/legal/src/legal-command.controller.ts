import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { requireInternalServiceToken, type InternalMessage } from './internal-auth';
import { LegalService, type PrincipalType } from './legal.service';

type LegalCommandMessage = InternalMessage & {
  tenantId?: string;
  principalType?: PrincipalType;
  principalId?: string;
  email?: string;
  locale?: string;
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
  sessionId?: string;
  policyPresentation?: unknown;
  query?: Record<string, unknown>;
};

@Controller()
export class LegalCommandController {
  constructor(private readonly legalService: LegalService) {}

  @MessagePattern({ cmd: 'legal.documents.current' })
  async legalDocumentsCurrent(@Payload() payload: LegalCommandMessage) {
    requireInternalServiceToken(payload);
    return this.legalService.getCurrentRequiredDocuments(payload.locale);
  }

  @MessagePattern({ cmd: 'legal.acceptance.status' })
  async legalAcceptanceStatus(@Payload() payload: LegalCommandMessage) {
    requireInternalServiceToken(payload);
    return this.legalService.getUserAcceptanceStatus(
      {
        tenantId: payload.tenantId,
        principalType: payload.principalType ?? 'user',
        principalId: payload.principalId,
        email: payload.email,
      },
      payload.locale,
    );
  }

  @MessagePattern({ cmd: 'legal.acceptance.accept' })
  async legalAcceptanceAccept(@Payload() payload: LegalCommandMessage) {
    requireInternalServiceToken(payload);
    return this.legalService.acceptRequiredDocuments(
      {
        tenantId: payload.tenantId,
        principalType: payload.principalType ?? 'user',
        principalId: payload.principalId,
        email: payload.email,
        ipAddress: payload.sourceIp,
        userAgent: payload.userAgent,
        requestId: payload.requestId,
        sessionId: payload.sessionId,
        ...(payload.policyPresentation === undefined ? {} : { policyPresentation: payload.policyPresentation }),
      },
      payload.locale,
    );
  }

  @MessagePattern({ cmd: 'legal.acceptance.audit.list' })
  async legalAcceptanceAuditList(@Payload() payload: LegalCommandMessage) {
    requireInternalServiceToken(payload);
    return this.legalService.listAcceptanceAudit({
      tenantId: payload.tenantId,
      principalId: stringQuery(payload.query, 'principalId'),
      documentType: stringQuery(payload.query, 'documentType'),
      documentVersion: stringQuery(payload.query, 'documentVersion'),
      limit: numberQuery(payload.query, 'limit'),
    });
  }

  // `tenantId` here is the tenant SLUG (see `TenantPurgeRequest`), matching the field every other
  // handler on this controller already reads `tenantId` as. `purgeId` is advisory and unused.
  @MessagePattern({ cmd: 'legal.tenant.purge' })
  async legalTenantPurge(@Payload() payload: LegalCommandMessage) {
    requireInternalServiceToken(payload);
    return this.legalService.purgeTenant(payload.tenantId ?? '');
  }
}

function stringQuery(query: Record<string, unknown> | undefined, key: string) {
  const value = query?.[key];
  return typeof value === 'string' ? value : undefined;
}

function numberQuery(query: Record<string, unknown> | undefined, key: string) {
  const value = query?.[key];
  return typeof value === 'number' ? value : undefined;
}
