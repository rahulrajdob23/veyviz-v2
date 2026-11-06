import { Body, Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { ResponsePolicyV1Schema } from '@veyviz/contracts/dist/response-policy-v1';
import { Tenant } from '../../auth/tenant.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RequirePermission } from '../../auth/permissions.decorator';
import type { RequestUser } from '../../auth/types';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { ResponsePolicyFollowUpChoicesService } from './response-policy-follow-up.service';

export const FollowUpChoicesRequestSchema = z.object({ policy: ResponsePolicyV1Schema, cursor: z.string().min(1).max(1024).optional(), query: z.string().trim().max(100).optional(), validateSelection: z.boolean().optional() }).strict();

@Controller('api/alerts/response-policies/follow-up')
export class ResponsePolicyFollowUpController {
  constructor(private readonly choices: ResponsePolicyFollowUpChoicesService) {}
  @Post('choices') @Roles('admin') @RequirePermission('alerts.response_policies.configure')
  list(@Body(new ZodValidationPipe(FollowUpChoicesRequestSchema)) body: z.infer<typeof FollowUpChoicesRequestSchema>, @Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser }) {
    return this.choices.list(body, tenantId, req.user, req.ip);
  }
}
