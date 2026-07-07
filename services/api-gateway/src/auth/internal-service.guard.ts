import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';

const INTERNAL_TOKEN_HEADER = 'x-internal-token';

@Injectable()
export class InternalServiceGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context
      .switchToHttp()
      .getRequest<
        Request & { headers: Record<string, string | string[] | undefined> }
      >();

    const expectedToken = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!expectedToken) {
      throw new UnauthorizedException(
        'INTERNAL_SERVICE_TOKEN is not configured',
      );
    }

    const providedToken = this.extractHeader(
      req.headers[INTERNAL_TOKEN_HEADER],
    );
    if (!providedToken || providedToken !== expectedToken) {
      throw new ForbiddenException('internal service token required');
    }

    return true;
  }

  private extractHeader(
    value: string | string[] | undefined,
  ): string | undefined {
    if (Array.isArray(value)) {
      return value[0]?.trim() || undefined;
    }
    if (typeof value !== 'string') {
      return undefined;
    }
    const token = value.trim();
    return token.length > 0 ? token : undefined;
  }
}
