import {
  CanActivate,
  ExecutionContext,
  HttpException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Request } from 'express';
import { LegalService } from '../api/legal/legal.service';
import { getRequestAuditMetadata } from '../common/request-audit';
import type { RequestUser } from './types';

const ALLOWED_EXACT_PATHS = new Set([
  '/health/live',
  '/health/ready',
  '/health/deep',
  '/api/health',
  '/api/healthz',
  '/api/legal/current',
  '/api/legal/me',
  '/api/legal/accept',
  '/api/legal/public/current',
  '/api/iam/me',
  '/api/iam/account/sessions',
  '/api/iam/account/sessions/logout',
  '/api/mobile/v1/auth/config',
  '/api/mobile/v1/auth/login',
  '/api/mobile/v1/auth/exchange',
  '/api/mobile/v1/auth/login-internal',
  '/api/mobile/v1/auth/refresh',
  '/api/mobile/v1/auth/logout',
]);

const ALLOWED_PREFIXES = ['/api/auth/', '/api/internal/'];

@Injectable()
export class LegalAcceptanceGuard implements CanActivate {
  constructor(private readonly legalService: LegalService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context
      .switchToHttp()
      .getRequest<Request & { user?: RequestUser; id?: string }>();
    const path = this.requestPath(req);

    if (req.method === 'OPTIONS' || this.isAllowedBeforeAcceptance(path)) {
      return true;
    }

    const user = req.user;
    if (!user) {
      return true;
    }
    const principalType = user.principalType ?? 'user';
    if (principalType !== 'user') {
      return true;
    }
    if (!path.startsWith('/api/')) {
      return true;
    }

    const metadata = getRequestAuditMetadata(req);
    let allowed = false;
    try {
      allowed = await this.legalService.hasAcceptedAllRequiredDocuments({
        tenantId: user.tenantId,
        principalType,
        principalId: user.sub,
        email: user.email,
        requestId: metadata.requestId,
      });
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw new ServiceUnavailableException(
        'legal acceptance check unavailable',
      );
    }

    if (allowed) {
      return true;
    }

    throw new HttpException(
      {
        code: 'LEGAL_ACCEPTANCE_REQUIRED',
        message:
          'You must accept the current legal documents before using Veyviz.',
        redirectTo: '/legal/accept',
      },
      428,
    );
  }

  private isAllowedBeforeAcceptance(path: string) {
    return (
      ALLOWED_EXACT_PATHS.has(path) ||
      ALLOWED_PREFIXES.some((prefix) => path.startsWith(prefix))
    );
  }

  private requestPath(req: Request) {
    const raw = req.originalUrl ?? req.url ?? '';
    return raw.split('?')[0]?.trim().toLowerCase() || '/';
  }
}
