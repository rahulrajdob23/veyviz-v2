import { Module } from '@nestjs/common';
import { KeycloakAdminService } from './clients/keycloak-admin.service';
import { KeycloakProvisionerService } from './domain/keycloak-provisioner.service';

/** Existing-tenant client convergence requires no Mongo or IAM worker lifecycle. */
@Module({
  providers: [KeycloakAdminService, KeycloakProvisionerService],
  exports: [KeycloakProvisionerService],
})
export class TenantClientReconcileModule {}