import { Injectable, Logger } from '@nestjs/common';
import type { TenantPurgeResult } from '@veyviz/contracts';
import { lockAiInboxTenant } from '../../services/ai-inbox.store';
import { ForensicsDbService } from '../../persistence/forensics-db.service';

/**
 * `forensics.tenant.purge` — deletes a tenant's whole forensic-search graph.
 *
 * Every child table (`forensics_search_source_snapshot`, `forensics_search_people(_snapshot)`,
 * `forensics_search_tasks`, `forensics_search_results`, `forensics_results`,
 * `forensics_dispatch_attempts`, `forensics_callback_events`, `forensics_evidence_artifacts`,
 * `forensics_audit_entries`/`forensics_audit_events`) carries
 * `search_id REFERENCES forensics_searches(search_id) ON DELETE CASCADE`, so deleting the parent
 * row removes the whole graph in one statement.
 *
 * `forensics_dispatch_outbox` cascades the same way, but it is also one of the two OWNED
 * collections this handler must report a count for
 * (`TENANT_PURGE_OWNED_COLLECTIONS['forensics']`), so
 * it is deleted EXPLICITLY, first, in the same transaction. Counting it after the cascade would
 * always read zero — on the first purge as much as on every re-drive — so the row count has to be
 * taken from the delete that actually removes it.
 *
 * THE ONE INVARIANT ABOVE ALL: both statements filter on `tenant_id = $1`, parameterized, never
 * interpolated. A handler that could ever touch another tenant's row is the worst defect this
 * product can ship.
 */
const TENANT_ID_REQUIRED = 'forensics_purge_tenant_id_required';
const STORE_UNAVAILABLE = 'forensics_purge_store_unavailable';

@Injectable()
export class ForensicsTenantPurgeService {
  private readonly logger = new Logger(ForensicsTenantPurgeService.name);

  constructor(private readonly db: ForensicsDbService) {}

  async purgeTenant(tenantId: string): Promise<TenantPurgeResult> {
    const tenant = tenantId?.trim();
    if (!tenant) {
      return { ok: false, reason: TENANT_ID_REQUIRED };
    }

    try {
      return await this.db.transaction(async (client) => {
        const tenantHash = await lockAiInboxTenant(client, tenant);
        await client.query(
          'INSERT INTO forensics_ai_tenant_fences (tenant_hash) VALUES ($1) ON CONFLICT DO NOTHING',
          [tenantHash],
        );
        const notices = await client.query(
          'DELETE FROM forensics_ai_notices WHERE tenant_id = $1',
          [tenant],
        );
        const jobs = await client.query('DELETE FROM forensics_ai_jobs WHERE tenant_id = $1', [
          tenant,
        ]);
        const configurations = await client.query(
          'DELETE FROM forensics_ai_execution_configurations WHERE tenant_id = $1',
          [tenant],
        );
        // Explicit and first: this row count is the one this command owes. The cascade below would
        // also remove any outbox rows still standing, but by then they are already gone and would
        // count as zero.
        const outbox = await client.query(
          'DELETE FROM forensics_dispatch_outbox WHERE tenant_id = $1',
          [tenant],
        );
        const searches = await client.query('DELETE FROM forensics_searches WHERE tenant_id = $1', [
          tenant,
        ]);
        const deleted: Record<string, number> = {
          forensicsAiNotices: notices.rowCount ?? 0,
          forensicsAiJobs: jobs.rowCount ?? 0,
          forensicsAiExecutionConfigs: configurations.rowCount ?? 0,
          forensicsOutbox: outbox.rowCount ?? 0,
          forensicsSearches: searches.rowCount ?? 0,
        };
        return { ok: true, deleted };
      });
    } catch (error) {
      this.logger.error(
        `forensics.tenant.purge could not clear tenant ${tenant}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
      // Terminal, not retryable: a query that throws here is either a database this service cannot
      // reach at all — every other forensics command is failing too, and an operator needs to see
      // that — or a malformed statement, which no retry fixes.
      return { ok: false, reason: STORE_UNAVAILABLE };
    }
  }
}
