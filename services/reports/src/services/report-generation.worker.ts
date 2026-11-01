import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { startAdaptivePoller, type AdaptivePoller } from '@veyviz/shared/dist/domain/adaptive-poller';
import { reportGenerationScopeSchema, type ReportGenerationScope } from '@veyviz/contracts/dist/report-generation-scope';
import { ReportGenerationRequestsService, reportFixedCutSchema, reportGenerationRequestSchema,
  type GenerationRequest } from './report-generation-requests.service';
import { ReportsService } from './reports.service';
import { ReportSnapshotsService } from './report-snapshots.service';
import type { ReportGenerationRequestEntity } from '../models/report-generation-request.model';

export const REPORT_GENERATION_AUTHORITY = Symbol('REPORT_GENERATION_AUTHORITY');
export type ReportGenerationAuthority = {
  authorize(request: GenerationRequest): Promise<{ generationScope: ReportGenerationScope;
    cameraAliases: Array<{ registryId: string; aliases: string[] }> }>;
};

@Injectable()
export class ReportGenerationWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReportGenerationWorker.name);
  private poller?: AdaptivePoller;
  private draining?: Promise<boolean>;
  private stopping = true;
  constructor(private readonly requests: ReportGenerationRequestsService, private readonly reports: ReportsService,
    private readonly snapshots: ReportSnapshotsService,
    @Inject(REPORT_GENERATION_AUTHORITY) private readonly authority: ReportGenerationAuthority) {}

  onModuleInit() {
    this.stopping = false;
    this.poller = startAdaptivePoller({ activeIntervalMs: 1_000, maxIdleIntervalMs: 15_000 }, () => this.requestPass());
  }
  async onModuleDestroy() { this.stopping = true; this.poller?.stop(); await this.draining; }
  private requestPass(): Promise<boolean> {
    if (this.stopping) return Promise.resolve(false);
    if (this.draining) return this.draining;
    const pass = this.processOnce().catch(() => { this.logger.warn('Report generation pass failed'); return false; });
    const tracked = pass.finally(() => { if (this.draining === tracked) this.draining = undefined; });
    this.draining = tracked;
    return tracked;
  }

  async processOnce(): Promise<boolean> {
    if (await this.requests.expireDue()) return true;
    const claim = await this.requests.claimCaptured() ?? await this.requests.claim();
    if (!claim) return false;
    return this.processClaim(claim);
  }

  async processClaim(claim: ReportGenerationRequestEntity): Promise<boolean> {
    let completed = false;
    try {
      const request = reportGenerationRequestSchema.parse(claim.request);
      if (request.tenantId !== claim.tenantId || request.reportRunId !== claim.reportRunId || request.actorId !== claim.actorId) {
        throw new Error('Report request identity mismatch');
      }
      if (createHash('sha256').update(JSON.stringify(request)).digest('hex') !== claim.requestHash) {
        throw new Error('Report request hash mismatch');
      }
      const current = await this.authority.authorize(request);
      const scope = reportGenerationScopeSchema.parse(current.generationScope);
      const canonical = (ids: string[]) => JSON.stringify([...ids].sort());
      const aliases = (values: Array<{registryId: string; aliases: string[]}>) => JSON.stringify(values.map(row =>
        ({ registryId: row.registryId, aliases: [...row.aliases].sort() })).sort((a, b) => a.registryId.localeCompare(b.registryId)));
      if (!scope.allowedCameraIds.length || scope.tenantId !== request.tenantId || scope.principalId !== request.actorId ||
          scope.tenantWideAuthority !== request.scope.tenantWideAuthority ||
          canonical(scope.allowedCameraIds) !== canonical(request.scope.cameraIds) ||
          aliases(current.cameraAliases) !== aliases(request.scope.cameraAliases)) throw new Error('Report authority changed');
      if (claim.state === 'waiting') {
        await this.requests.capture(claim);
        return true;
      }
      if (claim.state !== 'captured') throw new Error('Report request state is invalid');
      const cut = reportFixedCutSchema.parse(claim.incidentCut);
      const fixedCut = { requestHash: claim.requestHash, targetRevision: request.targetRevision, cut };
      const context = { tenantId: request.tenantId, reportRunId: request.reportRunId, site: request.scope.siteId,
        from: new Date(request.scope.from).toISOString(), to: new Date(request.scope.to).toISOString(),
        timezone: request.scope.timezone, locale: request.locale, generatedAt: request.generatedAt };
      await this.reports.buildTemplateData(request.scope.to - request.scope.from, request.scope.siteId, request.tenantId,
        { locale: request.locale }, context, undefined, undefined, scope, fixedCut);
      const saved = await this.snapshots.readRun(request.tenantId, request.reportRunId);
      const expected = { requestHash: claim.requestHash, targetRevision: request.targetRevision,
        cutHash: createHash('sha256').update(JSON.stringify(cut)).digest('hex') };
      if (JSON.stringify(saved.snapshot.fixedCutReceipt) !== JSON.stringify(expected)) throw new Error('Frozen report receipt mismatch');
      completed = true;
      return true;
    } finally {
      if (claim.state === 'captured') await this.requests.finishAssembly(claim, completed);
      else if (claim.state === 'waiting') await this.requests.releaseWaiting(claim);
    }
  }
}
