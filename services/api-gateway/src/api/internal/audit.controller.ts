import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { InternalServiceGuard } from '../../auth/internal-service.guard';
import { PermissionsResolverService } from '../../auth/permissions-resolver.service';
import { redactAuditContext } from '../../common/audit-redaction';
import { ZodValidationPipe } from '../../common/zod.pipe';

const InternalAuditSchema = z.object({
  tenantId: z.string().trim().min(1).max(200),
  actorId: z.string().trim().min(1).max(200),
  action: z.string().trim().min(1).max(200),
  decision: z.enum(['allow', 'deny']),
  reason: z.string().trim().min(1).max(200).optional(),
  requestId: z.string().trim().min(1).max(200).optional(),
  sourceIp: z.string().trim().min(1).max(200).optional(),
  userAgent: z.string().trim().min(1).max(1024).optional(),
  writeSource: z.string().trim().min(1).max(200).optional(),
  context: z.record(z.unknown()).optional(),
});

type InternalAuditInput = z.infer<typeof InternalAuditSchema>;

@ApiTags('internal')
@Controller('/api/internal/audit')
export class InternalAuditController {
  constructor(private readonly audit: PermissionsResolverService) {}

  @Post()
  @UseGuards(InternalServiceGuard)
  async record(
    @Body(new ZodValidationPipe(InternalAuditSchema))
    body: InternalAuditInput,
  ) {
    await this.audit.recordAuditEvent({
      ...body,
      context: redactAuditContext(body.context),
    });
    return { ok: true };
  }
}
