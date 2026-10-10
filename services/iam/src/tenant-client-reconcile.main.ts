import { NestFactory } from '@nestjs/core';
import { TenantClientReconcileModule } from './tenant-client-reconcile.module';
import { KeycloakProvisionerService } from './domain/keycloak-provisioner.service';

export function reconciliationTargets(env: NodeJS.ProcessEnv) {
  const tenants: unknown = JSON.parse(env.IAM_CLIENT_RECONCILE_TENANTS ?? '[]');
  const actorId = env.IAM_CLIENT_RECONCILE_ACTOR_ID?.trim();
  if (
    !actorId ||
    !/^[A-Za-z0-9._:@-]{1,180}$/.test(actorId) ||
    !Array.isArray(tenants) ||
    !tenants.length ||
    tenants.length > 25 ||
    tenants.some(
      (value) =>
        typeof value !== 'string' ||
        !/^[a-z0-9][a-z0-9-]{0,62}$/.test(value) ||
        value === 'master' ||
        value === env.PLATFORM_OPERATOR_REALM?.trim(),
    ) ||
    new Set(tenants).size !== tenants.length
  ) {
    throw new Error('Explicit unique tenant list and operator actor are required');
  }
  return { tenants: tenants as string[], actorId };
}

export async function reconcileTenantClients(
  owner: Pick<KeycloakProvisionerService, 'ensureClients'>,
  env: NodeJS.ProcessEnv,
  emit: (line: string) => void,
) {
  const { tenants, actorId } = reconciliationTargets(env);
  const nativeEnabled = new Set(
    (env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ALLOWED_TENANTS ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean),
  );
  for (const tenantId of tenants) {
    const result = await owner.ensureClients({
      tenantId,
      nativeCredentialLoginEnabled:
        env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED === 'true' || nativeEnabled.has(tenantId),
    });
    for (const receipt of result.clientCreationReceipts ?? []) {
      emit(
        JSON.stringify({
          event: 'tenant_client_created',
          tenantId,
          actorId,
          realm: receipt.realm,
          clientId: receipt.clientId,
          clientUuid: receipt.clientUuid,
          invocationId: receipt.invocationId,
        }),
      );
    }
    emit(
      JSON.stringify({
        event: 'tenant_client_reconcile',
        tenantId,
        actorId,
        success: result.success,
      }),
    );
    if (!result.success) throw new Error('Tenant client reconciliation was refused');
  }
}

export async function main() {
  // Validate before constructing any owner providers. Reuse the existing bounded
  // client-only graph: no Mongo, binding backfill, transaction guard or worker lifecycle.
  reconciliationTargets(process.env);
  const app = await NestFactory.createApplicationContext(TenantClientReconcileModule, {
    logger: false,
    abortOnError: false,
  });
  try {
    await reconcileTenantClients(app.get(KeycloakProvisionerService), process.env, console.log);
  } finally {
    await app.close();
  }
}

if (require.main === module)
  main().catch(() => {
    console.error('tenant_client_reconcile failed; inspect owner readiness and configuration');
    process.exitCode = 1;
  });
