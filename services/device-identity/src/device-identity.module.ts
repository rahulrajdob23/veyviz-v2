import { Module } from '@nestjs/common';
import { DeviceIdentityPostgresService } from './persistence/device-identity-postgres.service';
import { DeviceIdentityHealthController } from './health/device-identity-health.controller';
import { DeviceIdentityController } from './domain/device-identity.controller';
import { DeviceIdentityAuthorityService } from './domain/device-identity-authority.service';
import { DeviceIdentityTenantPurgeService } from './domain/device-identity-tenant-purge.service';
import { CertificateAuthorityService } from './domain/certificate-authority.service';
import { DeviceIdentityStore } from './persistence/device-identity.store';
import { TopologyIdentityDependenciesClient } from './domain/topology-identity-dependencies.client';
import { ServiceClientLifecycleOwnerService } from './domain/service-client-lifecycle-owner.service';
import { IntegrationSubscriptionsService } from './domain/integration-subscriptions.service';
import { IntegrationSubscriptionStore } from './persistence/integration-subscription.store';
import { DeviceIdentityPolicyController } from './device-identity-policy.controller';
import { DeviceIdentityPolicyService } from './device-identity-policy.service';
import { RuntimeProjectionOutboxWorker } from './domain/runtime-projection-outbox.worker';
import { IamDeviceRuntimeClient } from './domain/iam-device-runtime.client';
import { AiWorkerAuthorityService } from './domain/ai-worker-authority.service';
import { AiWorkerController } from './domain/ai-worker.controller';
import { AI_ASSIGNMENT_VALIDATOR } from './domain/service-client-ai-assignment';
import { ForensicsAssignmentValidationClient } from './domain/forensics-assignment-validation.client';
import { MeasurementWorkWriterClient } from './domain/measurement-work-writer.client';
import { MeasurementPlanIntentClient } from './domain/measurement-plan-intent.client';

@Module({
  controllers: [
    DeviceIdentityHealthController,
    DeviceIdentityController,
    DeviceIdentityPolicyController,
    AiWorkerController,
  ],
  providers: [
    DeviceIdentityPostgresService,
    DeviceIdentityStore,
    CertificateAuthorityService,
    DeviceIdentityAuthorityService,
    DeviceIdentityTenantPurgeService,
    TopologyIdentityDependenciesClient,
    ServiceClientLifecycleOwnerService,
    IntegrationSubscriptionStore,
    IntegrationSubscriptionsService,
    DeviceIdentityPolicyService,
    RuntimeProjectionOutboxWorker,
    MeasurementWorkWriterClient,
    MeasurementPlanIntentClient,
    IamDeviceRuntimeClient,
    AiWorkerAuthorityService,
    ForensicsAssignmentValidationClient,
    { provide: AI_ASSIGNMENT_VALIDATOR, useExisting: ForensicsAssignmentValidationClient },
  ],
})
export class DeviceIdentityModule {}
