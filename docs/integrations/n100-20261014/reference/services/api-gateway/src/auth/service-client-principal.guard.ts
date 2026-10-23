import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import type { RequestUser } from './types';

@Injectable()
export class ServiceClientPrincipalGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context
      .switchToHttp()
      .getRequest<Request & { user?: RequestUser }>();
    if (req.user?.principalType !== 'client') {
      throw new UnauthorizedException('service client principal required');
    }
    return true;
  }
}
