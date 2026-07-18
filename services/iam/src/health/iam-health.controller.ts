import { Controller, Get } from '@nestjs/common';
import { IAM_OWNER_COMMANDS, IAM_OWNER_SERVICE } from '@veyviz/contracts';

@Controller('health')
export class IamHealthController {
  @Get()
  health() {
    return {
      status: 'ok',
      service: IAM_OWNER_SERVICE,
      authority: 'human-iam',
      commandCount: IAM_OWNER_COMMANDS.length,
      policyAuditOwner: 'policy-audit-service',
      topologyDependency: 'camera-references-only',
    };
  }
}
