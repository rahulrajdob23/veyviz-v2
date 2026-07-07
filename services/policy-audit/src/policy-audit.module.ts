import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PolicyAuditController } from './policy-audit.controller';
import { PolicyAuditHealthController } from './health/policy-audit-health.controller';
import { PolicyAuditRuntimeService } from './policy-audit-runtime.service';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true })],
  controllers: [PolicyAuditHealthController, PolicyAuditController],
  providers: [PolicyAuditRuntimeService],
})
export class PolicyAuditModule {}
