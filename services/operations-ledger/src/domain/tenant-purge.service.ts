import { OperationsTaskWorkflowEntity } from '../models/operations-task-workflow.model';
import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { TenantPurgeResult } from '@veyviz/contracts';
import type { Model } from 'mongoose';
import { OperationsContextEntity } from '../models/operations-context.model';
import { OperationsEvidenceHealthSnapshotEntity } from '../models/operations-evidence-health-snapshot.model';
import { OperationsLedgerEventEntity } from '../models/operations-ledger-event.model';
import { OperationsReportEntity } from '../models/operations-report.model';
import { OperationsRuleEntity } from '../models/operations-rule.model';
import { OperationsVisitEntity } from '../models/operations-visit.model';
import { OperationsGuestIdentityEntity } from '../models/operations-guest-identity.model';
import { OperationsGuestIdentityPolicyEntity } from '../models/operations-guest-identity-policy.model';
import { AlertsTriageProjectionService } from '../alerts-triage-projection.service';

/**
 * `operations-ledger.tenant.purge` -- pinned in
 * `TENANT_PURGE_OWNED_COLLECTIONS['operations-ledger.tenant.purge']` (`libs/contracts`).
 *
 * All declared models carry `tenantId!: string` and are indexed on it (see each model file), so
 * `deleteMany({ tenantId })` is an indexed exact-match delete, not a scan. Fifteen other models in
 * this service (`operations-area`, `operations-audit-log`, `operations-dead-letter`, etc.) are NOT
 * in this list and are deliberately left untouched -- they are not declared owned by this command,
 * and reaching past the declared set here would be a second, undeclared purge nobody can audit.
 */
const OWNED_COLLECTIONS = [
  'ledgerEvents',
  'rules',
  'contexts',
  'evidenceHealth',
  'ledgerReports',
  'taskWorkflows',
  'visits',
  'guestIdentities',
  'guestIdentityPolicies',
] as const;

@Injectable()
export class OperationsLedgerTenantPurgeService {
  private readonly logger = new Logger(OperationsLedgerTenantPurgeService.name);

  constructor(
    @InjectModel(OperationsLedgerEventEntity.name)
    private readonly ledgerEvents: Model<OperationsLedgerEventEntity>,
    @InjectModel(OperationsRuleEntity.name)
    private readonly rules: Model<OperationsRuleEntity>,
    @InjectModel(OperationsContextEntity.name)
    private readonly contexts: Model<OperationsContextEntity>,
    @InjectModel(OperationsEvidenceHealthSnapshotEntity.name)
    private readonly evidenceHealth: Model<OperationsEvidenceHealthSnapshotEntity>,
    @InjectModel(OperationsReportEntity.name)
    private readonly ledgerReports: Model<OperationsReportEntity>,
    private readonly alertTriageProjection: AlertsTriageProjectionService,
    @InjectModel(OperationsTaskWorkflowEntity.name) private readonly taskWorkflows: Model<OperationsTaskWorkflowEntity> = undefined!,
  ) {}

  /**
   * Idempotent by construction: a re-drive against an already-purged (or never-populated) tenant
   * finds nothing in every collection and reports all-zero counts, which `TenantPurgeResult`
   * documents as a legitimate answer, not a failure.
   *
   * THE ONE INVARIANT: every filter is `{ tenantId }`, on the exact string this handler was given.
   * Nothing here may ever delete a document whose `tenantId` differs from the argument.
   *
   * THE ARGUMENT IS VALIDATED HERE, NOT ONLY AT THE CALLER. `operations-ledger.service.ts`
   * `requireAuthorizedPayload` already refuses a blank tenantId with `TENANT_REQUIRED` before this
   * method is reached, so this is defence in depth -- but it is the one place where a future caller
   * plus Mongoose's undefined-key stripping turns `deleteMany({ tenantId })` into `deleteMany({})`,
   * which is every tenant's ledger and this service's own evidence with it.
   */
  async purgeTenant(tenantId: string): Promise<TenantPurgeResult> {
    const scope = typeof tenantId === 'string' ? tenantId.trim() : '';
    if (!scope) {
      this.logger.error('operations-ledger.tenant.purge called with no tenantId; refusing');
      return { ok: false, reason: 'operations_ledger_purge_tenant_required' };
    }

    const deleted: Record<string, number> = {};
    try {
      // Commit the retained fence with projection deletion before other owner cleanup.
      deleted.alertTriageTransitions = await this.alertTriageProjection.purgeTenant(scope);
      for (const [collection, model] of this.tenantScopedModels()) {
        const result = await model.deleteMany({ tenantId: scope }).exec();
        deleted[collection] = result?.deletedCount ?? 0;
      }
    } catch (error) {
      this.logger.error(
        `operations-ledger.tenant.purge could not clear its own collections for tenant ${scope}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
      return { ok: false, reason: 'operations_ledger_purge_store_unavailable' };
    }
    return { ok: true, deleted };
  }

  /**
   * PAIRED WITH `OWNED_COLLECTIONS`, and the pairing is asserted rather than trusted -- same shape
   * as `iam`'s reference `tenant-purge.service.ts`. A length mismatch throws rather than silently
   * reporting counts under the wrong key.
   */
  private tenantScopedModels(): ReadonlyArray<readonly [string, Model<unknown>]> {
    const models = [
      this.ledgerEvents,
      this.rules,
      this.contexts,
      this.evidenceHealth,
      this.ledgerReports,
      this.taskWorkflows,
      this.ledgerEvents.db.model(OperationsVisitEntity.name),
      this.ledgerEvents.db.model(OperationsGuestIdentityEntity.name),
      this.ledgerEvents.db.model(OperationsGuestIdentityPolicyEntity.name),
    ] as unknown as Model<unknown>[];
    if (models.length !== OWNED_COLLECTIONS.length) {
      throw new Error('operations-ledger purge collection list and model list disagree');
    }
    return OWNED_COLLECTIONS.map((collection, index) => [collection, models[index]] as const);
  }
}
