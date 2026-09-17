import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AiIntegrationEntity, AiIntegrationSchema } from './ai-integration.model';
import { AiIntegrationService } from './ai-integration.service';

/**
 * Pack 07 WI-1, packaged so L1 can attach it with one import line.
 *
 * `AI_SERVICE_CLIENT_AUTHORITY` is deliberately NOT provided, exactly as `TenancyModule` declines
 * to provide `TENANCY_IDENTITY_PROVISIONER`. The adapter sends `service-client.certificates.list`
 * to device-identity and belongs with the rest of this lane's device-identity work; registering a
 * stub here would make "does this vendor still hold a live certificate?" answerable by a module
 * that has never asked anyone, which is the fail-open the delete refusal exists to prevent. Absent,
 * the service refuses the delete.
 *
 * NOT YET IMPORTED BY `TenancyModule`. That file is the L1 lane's module boundary
 * (`delivery/README.md` ownership matrix), so the one-line import is requested in
 * `docs/platform/multi-tenant-provisioning/delivery/contract-requests/l4-1.md` rather than taken.
 * Until it lands, nothing in this module is constructed at runtime and the collection is never
 * opened — which is why this increment claims a built aggregate and NOT a running one.
 */
@Module({
  imports: [
    MongooseModule.forFeature([{ name: AiIntegrationEntity.name, schema: AiIntegrationSchema }]),
  ],
  providers: [AiIntegrationService],
  exports: [AiIntegrationService],
})
export class AiIntegrationModule {}
