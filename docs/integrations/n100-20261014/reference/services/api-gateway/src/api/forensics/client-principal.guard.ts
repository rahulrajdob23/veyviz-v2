import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import type { RequestUser } from '../../auth/types';
import { PermissionsResolverService } from '../../auth/permissions-resolver.service';
import { getRequestAuditMetadata } from '../../common/request-audit';

@Injectable()
export class ForensicsClientPrincipalGuard implements CanActivate {
  constructor(private readonly audit: PermissionsResolverService) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context
      .switchToHttp()
      .getRequest<Request & { user?: RequestUser }>();
    const metadata = getRequestAuditMetadata(req);
    const tenantId = req.user?.tenantId ?? 'unattributed';
    const actorId = req.user?.sub ?? 'anonymous';
    if (!req.user) {
      void this.audit.recordAuditEvent({
        tenantId,
        actorId,
        action: 'forensics.callback.client_principal.enforce',
        decision: 'deny',
        reason: 'missing_user',
        sourceIp: metadata.sourceIp,
        userAgent: metadata.userAgent,
        context: {
          method: metadata.method,
          path: metadata.path,
        },
        requestId: metadata.requestId,
        writeSource: 'api-gateway-forensics',
      });
      throw new UnauthorizedException('missing user');
    }
    if (req.user.principalType !== 'client') {
      void this.audit.recordAuditEvent({
        tenantId,
        actorId,
        action: 'forensics.callback.client_principal.enforce',
        decision: 'deny',
        reason: 'principal_type_not_client',
        sourceIp: metadata.sourceIp,
        userAgent: metadata.userAgent,
        context: {
          method: metadata.method,
          path: metadata.path,
          principalType: req.user.principalType,
        },
        requestId: metadata.requestId,
        writeSource: 'api-gateway-forensics',
      });
      throw new ForbiddenException(
        'forensics callbacks require a client principal',
      );
    }
    return true;
  }
}
