import { Injectable } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { withInternalToken } from '../../common/internal-payload';
import {
  OWNER_VALIDATION_MESSAGE_PATTERN,
  throwRpcHttpException,
} from '../../common/rpc-http-error';

type PrincipalType = 'user' | 'client' | 'device';

type LegalCommandMessage = {
  internalToken?: string;
  tenantId?: string;
  principalType?: PrincipalType;
  principalId?: string;
  email?: string;
  locale?: string;
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
  sessionId?: string;
  query?: Record<string, unknown>;
};

type PrincipalInput = {
  tenantId: string;
  principalType?: PrincipalType;
  principalId: string;
  email?: string;
  locale?: string;
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
  sessionId?: string;
};

@Injectable()
export class LegalService {
  private readonly legalClient: ClientProxy;

  constructor() {
    this.legalClient = createInternalTcpClient({
      hostEnvKeys: ['LEGAL_SERVICE_HOST', 'LEGAL_HOST'],
      portEnvKeys: ['LEGAL_SERVICE_PORT', 'LEGAL_PORT'],
      defaultHost: 'legal-service',
      defaultPort: 7007,
      tlsServername: 'legal-service',
      tlsEnabledEnvKeys: ['LEGAL_SERVICE_TLS_ENABLED', 'LEGAL_TLS_ENABLED'],
    });
  }

  async getCurrentRequiredDocuments(locale?: string) {
    return this.sendLegal('legal.documents.current', {
      locale,
    });
  }

  async getUserAcceptanceStatus(input: PrincipalInput) {
    return this.sendLegal('legal.acceptance.status', {
      tenantId: input.tenantId,
      principalType: input.principalType ?? 'user',
      principalId: input.principalId,
      email: input.email,
      locale: input.locale,
      requestId: input.requestId,
    });
  }

  async acceptRequiredDocuments(input: PrincipalInput) {
    return this.sendLegal('legal.acceptance.accept', {
      tenantId: input.tenantId,
      principalType: input.principalType ?? 'user',
      principalId: input.principalId,
      email: input.email,
      locale: input.locale,
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      sessionId: input.sessionId,
    });
  }

  async hasAcceptedAllRequiredDocuments(
    input: PrincipalInput,
  ): Promise<boolean> {
    const status = (await this.getUserAcceptanceStatus(input)) as {
      productAccessAllowed?: unknown;
    };
    return status.productAccessAllowed === true;
  }

  async listAcceptanceAudit(input: {
    tenantId: string;
    principalId?: string;
    documentType?: string;
    documentVersion?: string;
    limit?: number;
  }) {
    return this.sendLegal('legal.acceptance.audit.list', {
      tenantId: input.tenantId,
      query: {
        principalId: input.principalId,
        documentType: input.documentType,
        documentVersion: input.documentVersion,
        limit: input.limit,
      },
    });
  }

  private async sendLegal(cmd: string, payload: LegalCommandMessage) {
    try {
      return await firstValueFrom(
        this.legalClient.send<unknown>({ cmd }, withInternalToken(payload)),
      );
    } catch (error) {
      // Shared with the Operations Ledger owner route: the two carried
      // byte-identical private copies of this translation.
      throwRpcHttpException(error, {
        badRequestMessagePattern: OWNER_VALIDATION_MESSAGE_PATTERN,
      });
    }
  }
}
