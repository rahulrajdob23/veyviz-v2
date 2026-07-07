import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { RequestUser } from './types';

export const Tenant = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext) => {
    const req = ctx.switchToHttp().getRequest<{ user?: RequestUser }>();
    return req.user?.tenantId;
  },
);
