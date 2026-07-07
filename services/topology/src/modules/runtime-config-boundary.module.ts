import { Module } from '@nestjs/common';
import { DOMAIN_BASE_IMPORTS } from './shared-domain-imports';
import { RuntimeConfigRefreshService } from '../services/runtime-config-refresh.service';

@Module({
  imports: DOMAIN_BASE_IMPORTS,
  providers: [RuntimeConfigRefreshService],
  exports: [RuntimeConfigRefreshService],
})
export class RuntimeConfigBoundaryModule {}
