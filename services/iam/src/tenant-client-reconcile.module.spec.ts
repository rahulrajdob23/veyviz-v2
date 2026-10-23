import { NestFactory } from '@nestjs/core';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { KeycloakAdminService } from './clients/keycloak-admin.service';
import { KeycloakProvisionerService } from './domain/keycloak-provisioner.service';
import { TenantClientReconcileModule } from './tenant-client-reconcile.module';

it('starts the actual client-only context without database or IAM lifecycle providers', async () => {
  expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, TenantClientReconcileModule) ?? []).toEqual([]);
  expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, TenantClientReconcileModule) ?? []).toEqual([]);
  expect(Reflect.getMetadata(MODULE_METADATA.PROVIDERS, TenantClientReconcileModule)).toEqual([
    KeycloakAdminService, KeycloakProvisionerService,
  ]);
  const app = await NestFactory.createApplicationContext(TenantClientReconcileModule, {
    logger: false,
    abortOnError: false,
  });
  try {
    expect(app.get(KeycloakAdminService)).toBeInstanceOf(KeycloakAdminService);
    expect(app.get(KeycloakProvisionerService)).toBeInstanceOf(KeycloakProvisionerService);
  } finally {
    await app.close();
  }
});