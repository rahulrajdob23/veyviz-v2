import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';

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

  private withInternalToken(payload: LegalCommandMessage) {
    const token = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!token) {
      throw new Error(
        'INTERNAL_SERVICE_TOKEN is required for internal service calls.',
      );
    }
    return {
      ...payload,
      internalToken: token,
    };
  }

  private async sendLegal(cmd: string, payload: LegalCommandMessage) {
    try {
      return await firstValueFrom(
        this.legalClient.send({ cmd }, this.withInternalToken(payload)),
      );
    } catch (error) {
      this.mapRpcError(error);
    }
  }

  private mapRpcError(error: unknown): never {
    const statusCode = this.extractRpcStatusCode(error);
    const message = this.extractRpcErrorMessage(error);
    if (statusCode === 400)
      throw new BadRequestException(message ?? 'invalid request');
    if (statusCode === 401)
      throw new UnauthorizedException(message ?? 'unauthorized');
    if (statusCode === 403)
      throw new ForbiddenException(message ?? 'forbidden');
    if (statusCode === 404) throw new NotFoundException(message ?? 'not found');
    if (message && /(required|invalid|unknown|not found)/i.test(message)) {
      throw new BadRequestException(message);
    }
    if (error instanceof Error) {
      throw error;
    }
    throw new Error(message ?? 'internal service call failed');
  }

  private extractRpcStatusCode(error: unknown): number | undefined {
    if (!error || typeof error !== 'object') return undefined;
    const status = (error as { status?: unknown }).status;
    if (typeof status === 'number') return status;
    const statusCode = (error as { statusCode?: unknown }).statusCode;
    if (typeof statusCode === 'number') return statusCode;
    const response = (error as { response?: unknown }).response;
    if (response && typeof response === 'object') {
      const responseStatus = (response as { statusCode?: unknown }).statusCode;
      if (typeof responseStatus === 'number') return responseStatus;
    }
    return undefined;
  }

  private extractRpcErrorMessage(error: unknown): string | undefined {
    if (!error || typeof error !== 'object') return undefined;
    const direct = (error as { message?: unknown }).message;
    if (typeof direct === 'string' && direct.trim()) return direct.trim();
    const response = (error as { response?: unknown }).response;
    if (response && typeof response === 'object') {
      const message = (response as { message?: unknown }).message;
      if (typeof message === 'string' && message.trim()) return message.trim();
      const responseError = (response as { error?: unknown }).error;
      if (typeof responseError === 'string' && responseError.trim())
        return responseError.trim();
    }
    return undefined;
  }
}
