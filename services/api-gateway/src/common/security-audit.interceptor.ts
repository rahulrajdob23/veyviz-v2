import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import type { Request } from 'express';
import { Observable } from 'rxjs';
import { catchError, tap } from 'rxjs/operators';
import { PermissionsResolverService } from '../auth/permissions-resolver.service';
import type { RequestUser } from '../auth/types';
import { getRequestAuditMetadata } from './request-audit';
import { redactAuditContext } from './audit-redaction';

type AuditedRequest = Request & {
  id?: string;
  route?: { path?: string };
  user?: RequestUser;
};

@Injectable()
export class SecurityAuditInterceptor implements NestInterceptor {
  constructor(private readonly audit: PermissionsResolverService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const req = http.getRequest<AuditedRequest>();
    const res = http.getResponse<{ statusCode?: number }>();

    if (!req || !res || !this.shouldAudit(req)) {
      return next.handle();
    }

    const metadata = getRequestAuditMetadata(req);
    const routeTemplate = req.route?.path;
    const tenantId = req.user!.tenantId;
    const actorId = req.user!.sub;
    const baseContext = {
      method: metadata.method,
      path: metadata.path,
      routeTemplate,
      params: nonEmptyObject(req.params),
      query: nonEmptyObject(req.query),
      body: nonEmptyObject(req.body),
    };

    return next.handle().pipe(
      tap(() => {
        void this.audit.recordAuditEvent({
          tenantId,
          actorId,
          action: 'http.mutation.execute',
          decision: 'allow',
          reason: 'mutation_request_succeeded',
          requestId: metadata.requestId,
          sourceIp: metadata.sourceIp,
          userAgent: metadata.userAgent,
          context: {
            ...redactAuditContext(baseContext),
            ...redactAuditContext({
              statusCode: res.statusCode,
            }),
          },
        });
      }),
      catchError((error) => {
        const statusCode =
          typeof error?.status === 'number'
            ? error.status
            : typeof error?.getStatus === 'function'
              ? error.getStatus()
              : typeof res.statusCode === 'number'
                ? res.statusCode
                : 500;

        void this.audit.recordAuditEvent({
          tenantId,
          actorId,
          action: 'http.mutation.execute',
          decision: 'deny',
          reason: this.classifyErrorReason(statusCode),
          requestId: metadata.requestId,
          sourceIp: metadata.sourceIp,
          userAgent: metadata.userAgent,
          context: {
            ...redactAuditContext(baseContext),
            ...redactAuditContext({
              statusCode,
            }),
          },
        });

        throw error;
      }),
    );
  }

  private shouldAudit(req: AuditedRequest): boolean {
    if (!req.user?.tenantId || !req.user?.sub) {
      return false;
    }

    const method = req.method?.toUpperCase();
    return (
      method === 'POST' ||
      method === 'PUT' ||
      method === 'PATCH' ||
      method === 'DELETE'
    );
  }

  private classifyErrorReason(statusCode: number): string {
    if (statusCode === 401) return 'mutation_request_unauthorized';
    if (statusCode === 403) return 'mutation_request_forbidden';
    if (statusCode === 404) return 'mutation_request_not_found';
    if (statusCode >= 400 && statusCode < 500) {
      return 'mutation_request_client_error';
    }
    return 'mutation_request_failed';
  }
}

function nonEmptyObject(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }
  const entries = Object.entries(value);
  return entries.length ? Object.fromEntries(entries) : undefined;
}
