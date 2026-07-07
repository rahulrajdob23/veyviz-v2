import { Module } from '@nestjs/common';
import { DOMAIN_BASE_IMPORTS } from './shared-domain-imports';
import { LEGAL_SERVICE_OWNERSHIP, LegalService } from '../services/legal.service';

export const LEGAL_BOUNDARY_OWNERSHIP = {
  ...LEGAL_SERVICE_OWNERSHIP,
  modulePath: 'services/topology/src/modules/legal-boundary.module.ts',
  exportedProviders: ['LegalService'],
  extractionState: 'foundation-only',
} as const;

@Module({
  imports: DOMAIN_BASE_IMPORTS,
  providers: [LegalService],
  exports: [LegalService],
})
export class LegalBoundaryModule {}
