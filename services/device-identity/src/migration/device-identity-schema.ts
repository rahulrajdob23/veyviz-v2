export const DEVICE_IDENTITY_SCHEMA_TABLES = [
  'device_identity_devices',
  'device_identity_runtime_projection_outbox',
  'device_identity_device_certificates',
  'device_identity_service_clients',
  'device_identity_service_client_certificates',
  'device_identity_bootstrap_tokens',
  'device_identity_certificate_authorities',
  'device_identity_revocations',
  'device_identity_integration_subscriptions',
  'device_identity_tenant_cutoffs',
  'device_identity_ai_assignment_audit',
  'device_identity_measurement_work_members',
  'device_identity_measurement_work_commands',
  'device_identity_measurement_work',
  'device_identity_measurement_plan_commands',
  'device_identity_measurement_plan_control',
  'device_identity_observation_grant_guards',
  'device_identity_observation_grant_cohorts',
  'device_identity_observation_grant_commands',
] as const;

export interface DeviceIdentitySchemaExecutor {
  query(sql: string): Promise<unknown>;
}

export async function applyDeviceIdentitySchema(
  executor: DeviceIdentitySchemaExecutor,
  sql: string,
) {
  const normalized = sql.trim();
  if (!normalized) throw new Error('DEVICE_IDENTITY_SCHEMA_EMPTY');
  for (const table of DEVICE_IDENTITY_SCHEMA_TABLES) {
    if (!normalized.includes(`create table if not exists ${table}`)) {
      throw new Error('DEVICE_IDENTITY_SCHEMA_CONTRACT_INCOMPLETE');
    }
  }
  await executor.query(normalized);
  return {
    status: 'applied_and_verified' as const,
    migration: '005_generic_observation_grants',
    tableCount: DEVICE_IDENTITY_SCHEMA_TABLES.length,
  };
}
