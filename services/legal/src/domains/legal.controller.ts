import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { requireInternalServiceToken } from '../auth/internal-auth';
import { LegalDomainService } from './legal.service';
import type { LegalCommandMessage } from './legal.types';

@Controller()
export class LegalDomainController {
  static readonly legalCommands = [
    'legal.documents.current',
    'legal.acceptance.status',
    'legal.acceptance.accept',
    'legal.acceptance.audit.list',
  ] as const;

  constructor(private readonly legalService: LegalDomainService) {}

  @MessagePattern({ cmd: 'legal.documents.current' })
  legalDocumentsCurrent(@Payload() payload: LegalCommandMessage) {
    this.requireInternal(payload);
    return this.legalService.getCurrentRequiredDocuments(payload.locale);
  }

  @MessagePattern({ cmd: 'legal.acceptance.status' })
  legalAcceptanceStatus(@Payload() payload: LegalCommandMessage) {
    this.requireInternal(payload);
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
  legalAcceptanceAccept(@Payload() payload: LegalCommandMessage) {
    this.requireInternal(payload);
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
      },
      payload.locale,
    );
  }

  @MessagePattern({ cmd: 'legal.acceptance.audit.list' })
  legalAcceptanceAuditList(@Payload() payload: LegalCommandMessage) {
    this.requireInternal(payload);
    return this.legalService.listAcceptanceAudit({
      tenantId: payload.tenantId,
      principalId: stringValue(payload.query?.principalId),
      documentType: stringValue(payload.query?.documentType),
      documentVersion: stringValue(payload.query?.documentVersion),
      limit: numberValue(payload.query?.limit),
    });
  }

  private requireInternal(payload: LegalCommandMessage) {
    requireInternalServiceToken(payload, 'legal service');
  }
}

function stringValue(value: unknown) {
  return typeof value === 'string' ? value : undefined;
}

function numberValue(value: unknown) {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim()) return Number(value);
  return undefined;
}
