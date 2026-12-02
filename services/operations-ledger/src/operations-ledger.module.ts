import { LedgerFactDispatcher } from './services/ledger-fact-dispatcher';
import { VisitFollowUpDispatcher } from './services/visit-follow-up-dispatcher';
import { TicketAcceptanceCandidates, ticketAcceptanceSweepAuthorityV3Provider } from './services/ticketing-acceptance-candidates';
import { Module } from '@nestjs/common';
import { OperationsLedgerMongoModule } from './config/operations-ledger-mongo.module';
import { OperationsLedgerObservabilityController } from './observability/operations-ledger-observability.controller';
import { OperationsLedgerCommandController } from './operations-ledger-command.controller';
import { TicketingClaimReleaseController } from './ticketing-claim-release.controller';
import { TicketingCloseController } from './ticketing-close.controller';
import { OperationsLedgerHealthController } from './operations-ledger-health.controller';
import { OperationsLedgerService } from './operations-ledger.service';
import { OperationsLedgerDomainService } from './domain/operations-ledger-domain.service';
import { OperationsLedgerTenantPurgeService } from './domain/tenant-purge.service';
import { AlertsTriageProjectionController } from './alerts-triage-projection.controller';
import { AlertsTriageProjectionService } from './alerts-triage-projection.service';
import { AlertsTriageReportService } from './alerts-triage-report.service';
import {
  CommandTowerLedgerScope, commandTowerLedgerAssertionVerifierProvider, commandTowerLedgerAuthorityProvider,
} from './domain/command-tower-ledger-authority.provider';
import { commandTowerCoreLedgerAuthorityProvider } from './domain/command-tower-ledger-core.provider';

@Module({
  imports: [OperationsLedgerMongoModule],
  controllers: [
    AlertsTriageProjectionController,
    OperationsLedgerCommandController,
    TicketingClaimReleaseController,
    TicketingCloseController,
    OperationsLedgerHealthController,
    OperationsLedgerObservabilityController,
  ],
  providers: [
    LedgerFactDispatcher,
    VisitFollowUpDispatcher,
    TicketAcceptanceCandidates,
    ticketAcceptanceSweepAuthorityV3Provider,
    AlertsTriageProjectionService,
    AlertsTriageReportService,
    OperationsLedgerService,
    OperationsLedgerDomainService,
    OperationsLedgerTenantPurgeService,
    CommandTowerLedgerScope,
    commandTowerLedgerAssertionVerifierProvider,
    commandTowerLedgerAuthorityProvider,
    commandTowerCoreLedgerAuthorityProvider,
  ],
})
export class OperationsLedgerModule {}
