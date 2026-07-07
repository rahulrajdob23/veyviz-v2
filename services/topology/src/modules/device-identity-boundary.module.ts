import { Module } from '@nestjs/common';
import { DOMAIN_BASE_IMPORTS } from './shared-domain-imports';
import { DeviceCaService } from '../services/device-ca.service';
import { DevicesService } from '../services/devices.service';
import { IntegrationSubscriptionsService } from '../services/integration-subscriptions.service';
import { ServiceClientCaService } from '../services/service-client-ca.service';
import { ServiceClientsService } from '../services/service-clients.service';
import { PolicyAuditBoundaryModule } from './policy-audit-boundary.module';
import { RuntimeConfigBoundaryModule } from './runtime-config-boundary.module';

@Module({
  imports: [PolicyAuditBoundaryModule, RuntimeConfigBoundaryModule, ...DOMAIN_BASE_IMPORTS],
  providers: [
    DevicesService,
    DeviceCaService,
    ServiceClientsService,
    ServiceClientCaService,
    IntegrationSubscriptionsService,
  ],
  exports: [
    DevicesService,
    DeviceCaService,
    ServiceClientsService,
    ServiceClientCaService,
    IntegrationSubscriptionsService,
  ],
})
export class DeviceIdentityBoundaryModule {}
