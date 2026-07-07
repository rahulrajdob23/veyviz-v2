import { Module } from '@nestjs/common';
import { DOMAIN_BASE_IMPORTS } from './shared-domain-imports';
import { PolicyAuditService } from '../services/policy-audit.service';

@Module({
  imports: DOMAIN_BASE_IMPORTS,
  providers: [PolicyAuditService],
  exports: [PolicyAuditService],
})
export class PolicyAuditBoundaryModule {}
