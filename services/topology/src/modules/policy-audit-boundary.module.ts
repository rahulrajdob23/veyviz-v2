import { Module } from '@nestjs/common';
import { PolicyAuditService } from '../services/policy-audit.service';

@Module({
  providers: [PolicyAuditService],
  exports: [PolicyAuditService],
})
export class PolicyAuditBoundaryModule {}
