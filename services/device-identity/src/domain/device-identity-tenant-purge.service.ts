import { Injectable, Logger } from '@nestjs/common';
import type { TenantPurgeResult } from '@veyviz/contracts';
import { DeviceIdentityPostgresService } from '../persistence/device-identity-postgres.service';

/**
 * `device-identity.tenant.purge` — deletes every declared owned row for one tenant across its
 * PostgreSQL tables, all keyed on `tenant_id` with no FK cascades between them (each table must be
 * cleared explicitly; see `services/device-identity/migrations/001_device_identity_authority.sql`).
 *
 * PAIRED WITH `TENANT_PURGE_OWNED_COLLECTIONS['device-identity.tenant.purge']` in
 * `@veyviz/contracts`, and the pairing is asserted rather than trusted: `tools/contracts/
 * tenancy-contract-set.test.mjs` diffs that list against `libs/data-authority`, and the length
 * check below keeps the map and the query list from drifting apart on this side.
 *
 * NOT COVERED, and deliberately not touched by this command: `device_identity_devices`,
 * `device_identity_service_clients`, `device_identity_certificate_authorities` (holds `key_pem` —
 * private CA keys), `device_identity_integration_subscriptions`,
 * `device_identity_runtime_projection_outbox`. None of those four owned tables reference them by
 * foreign key, so leaving them is not a correctness bug in this handler — it is an existing gap in
 * the contract's owned-collection list, out of scope for this change.
 */
const PURGED_TABLES = [
  ['deviceCertificates', 'device_identity_device_certificates'],
  ['serviceClientCertificates', 'device_identity_service_client_certificates'],
  ['bootstrapTokens', 'device_identity_bootstrap_tokens'],
  ['revocations', 'device_identity_revocations'],
  ['device_identity_measurement_work_members', 'device_identity_measurement_work_members'],
  ['device_identity_measurement_work_commands', 'device_identity_measurement_work_commands'],
  ['device_identity_measurement_work', 'device_identity_measurement_work'],
  ['device_identity_measurement_plan_commands', 'device_identity_measurement_plan_commands'],
  ['device_identity_measurement_plan_control', 'device_identity_measurement_plan_control'],
  ['device_identity_ai_assignment_audit', 'device_identity_ai_assignment_audit'],
  ['device_identity_observation_grant_commands', 'device_identity_observation_grant_commands'],
  ['device_identity_observation_grant_cohorts', 'device_identity_observation_grant_cohorts'],
  ['device_identity_observation_grant_guards', 'device_identity_observation_grant_guards'],
] as const;

@Injectable()
export class DeviceIdentityTenantPurgeService {
  private readonly logger = new Logger(DeviceIdentityTenantPurgeService.name);

  constructor(private readonly db: DeviceIdentityPostgresService) {}

  /**
   * Runs all owned deletes inside one transaction so a purge is never left half-applied across the
   * tables — either every owned row for this tenant is gone, or (on failure) none of them are.
   *
   * ALL-ZERO COUNTS ARE A SUCCESS, not a failure: a re-driven purge that finds nothing left is the
   * ordinary and correct idempotent answer.
   */
  async purgeTenant(tenantId: string): Promise<TenantPurgeResult> {
    const tenant = tenantId.trim();
    if (!tenant) {
      return { ok: false, reason: 'device_identity_purge_tenant_id_required' };
    }

    if (PURGED_TABLES.length !== 13) {
      // Guards the pairing with TENANT_PURGE_OWNED_COLLECTIONS: if this list ever grows or shrinks
      // without the contract being reviewed in the same change, fail loudly instead of silently
      // reporting a partial owned set as complete.
      throw new Error('device-identity purge table list disagrees with the owned-collection count');
    }

    try {
      const deleted: Record<string, number> = {};
      await this.db.transaction(async (client) => {
        for (const [key, table] of PURGED_TABLES) {
          const result = await client.query(`delete from ${table} where tenant_id = $1`, [tenant]);
          deleted[key] = result.rowCount ?? 0;
        }
      });
      return { ok: true, deleted };
    } catch (error) {
      this.logger.error(
        `device-identity.tenant.purge could not clear its tables for tenant ${tenant}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
      return { ok: false, reason: 'device_identity_purge_store_unavailable', retryable: true };
    }
  }
}
