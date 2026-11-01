import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'node:crypto';
import type { Model } from 'mongoose';
import { startAdaptivePoller, type AdaptivePoller } from '@veyviz/shared/dist/domain/adaptive-poller';
import { ReportIncidentProjectionCursorEntity } from '../models/incident-projection.model';
import { ReportIncidentProjectionService, type ReportIncidentOwnerReader } from './report-incident-projection.service';

export const REPORT_INCIDENT_PROJECTION_OWNER = Symbol('REPORT_INCIDENT_PROJECTION_OWNER');

@Injectable()
export class ReportIncidentProjectionWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReportIncidentProjectionWorker.name);
  private poller?: AdaptivePoller;
  private draining?: Promise<boolean>;
  private stopping = true;

  constructor(
    @InjectModel(ReportIncidentProjectionCursorEntity.name)
    private readonly cursors: Model<ReportIncidentProjectionCursorEntity>,
    private readonly projection: ReportIncidentProjectionService,
    @Inject(REPORT_INCIDENT_PROJECTION_OWNER) private readonly owner: ReportIncidentOwnerReader,
  ) {}

  onModuleInit() {
    this.stopping = false;
    this.poller = startAdaptivePoller({ activeIntervalMs: 1_000, maxIdleIntervalMs: 15_000 }, () => this.requestPass());
  }

  async onModuleDestroy() {
    this.stopping = true;
    this.poller?.stop();
    await this.draining;
  }

  private requestPass(): Promise<boolean> {
    if (this.stopping) return Promise.resolve(false);
    if (this.draining) return this.draining;
    const pass = this.processOnce().catch(() => {
      this.logger.warn('Incident projection background pass failed');
      return false;
    });
    const tracked = pass.finally(() => { if (this.draining === tracked) this.draining = undefined; });
    this.draining = tracked;
    return tracked;
  }

  async processOnce(): Promise<boolean> {
    const now = new Date();
    const token = randomUUID();
    const claim = await this.cursors.findOneAndUpdate({ refreshRequested: true,
      $or: [{ refreshLeaseUntil: { $exists: false } }, { refreshLeaseUntil: { $lte: now } }] },
      { $set: { refreshLeaseToken: token, refreshLeaseUntil: new Date(now.getTime() + 30_000) } },
      { new: true, sort: { refreshRequestedAt: 1, tenantId: 1 } }).lean().exec();
    if (!claim) return false;
    try {
      const current = await this.cursors.findOne({ tenantId: claim.tenantId }).lean().exec();
      const needsSnapshot = !current?.generationId || current.resetRequired || !current.baselineComplete ||
        current.sourceContractVersion !== 'alerts.incidents.changes.page.v2';
      const canSnapshot = Boolean(this.owner.readSnapshotPage);
      const caughtUp = needsSnapshot ? false : await this.projection.advanceChanges(claim.tenantId, this.owner);
      if (needsSnapshot && canSnapshot) await this.projection.advanceSnapshot(claim.tenantId, this.owner, token);
      const sameRequest = { tenantId: claim.tenantId, refreshLeaseToken: token, refreshVersion: claim.refreshVersion };
      await this.cursors.updateOne(sameRequest, { $set: {
        refreshRequested: !caughtUp && (!needsSnapshot || canSnapshot),
        ...(!caughtUp && (!needsSnapshot || canSnapshot) ? { refreshRequestedAt: new Date() } : {}),
        refreshState: caughtUp ? 'caught_up' : needsSnapshot && !canSnapshot ? 'snapshot_required' : 'pending',
      }, $unset: { refreshLeaseToken: '', refreshLeaseUntil: '' } }).exec();
    } finally {
      // A later request must not be cleared by the pass that preceded it.
      await this.cursors.updateOne({ tenantId: claim.tenantId, refreshLeaseToken: token },
        { $unset: { refreshLeaseToken: '', refreshLeaseUntil: '' } }).exec();
    }
    return true;
  }
}
