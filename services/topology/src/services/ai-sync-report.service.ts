import { BadRequestException, ConflictException, GoneException, Injectable } from '@nestjs/common';
import {
  AiAssignmentReadinessSchema,
  AiConfigurationAppliedRequestSchema,
  AiClientProjectionAppliedSchema,
  AiRouteIdSchema,
} from '@veyviz/contracts';
import { isDeepStrictEqual } from 'node:util';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { AiSyncReportEntity } from '../models/ai-sync-report.model';
import { TopologySyncEventEntity } from '../models/topology-sync-event.model';
import { requireInternalServiceToken, type InternalMessage } from '../domains/internal-auth';

type AiSyncReportMessage = InternalMessage & {
  tenantId: string;
  serviceClientId: string;
  reportType: 'applied' | 'readiness' | 'projection-applied';
  report: unknown;
};

const READINESS_FIELDS = [
  'connector',
  'mqttSubscription',
  'localRelay',
  'aiWorker',
  'cameraInput',
  'appliedConfiguration',
  'result',
  'evidence',
] as const;

@Injectable()
export class AiSyncReportService {
  constructor(
    @InjectModel(AiSyncReportEntity.name)
    private readonly reports: Model<AiSyncReportEntity>,
    @InjectModel(TopologySyncEventEntity.name)
    private readonly topologyEvents: Model<TopologySyncEventEntity>,
  ) {}

  async record(input: AiSyncReportMessage) {
    requireInternalServiceToken(input, 'topology service');
    const tenantId = AiRouteIdSchema.parse(input.tenantId);
    const serviceClientId = AiRouteIdSchema.parse(input.serviceClientId);

    if (input.reportType === 'projection-applied') {
      const report = AiClientProjectionAppliedSchema.parse(input.report);
      return this.save({ tenantId, serviceClientId, associationVersion: report.routeVersion,
        reportType: 'applied', reportKey: `projection:${report.registryId}:${report.calibrationVersion}`,
        orderingValue: report.projectionSeq, appliedRevision: String(report.calibrationVersion), report });
    }

    if (input.reportType === 'applied') {
      const report = AiConfigurationAppliedRequestSchema.parse(input.report);
      if (
        report.tenantId !== tenantId ||
        report.serviceClientId !== serviceClientId ||
        report.family !== 'topology'
      ) {
        throw new BadRequestException('topology configuration acknowledgement binding mismatch');
      }
      const cursor = this.parseCursor(report.cursor);
      await this.assertCursorCurrent(tenantId, cursor);
      return this.save({
        tenantId,
        serviceClientId,
        associationVersion: report.associationVersion,
        reportType: 'applied',
        reportKey: 'topology',
        orderingValue: cursor,
        ...(report.status === 'applied' ? { appliedRevision: report.revision } : {}),
        report,
      });
    }

    if (input.reportType !== 'readiness') {
      throw new BadRequestException('unsupported AI sync report type');
    }
    const report = AiAssignmentReadinessSchema.parse(input.report);
    if (
      report.association.tenantId !== tenantId ||
      report.association.serviceClientId !== serviceClientId ||
      !report.association.enabled
    ) {
      throw new BadRequestException('AI readiness association binding mismatch');
    }
    const observedAt = READINESS_FIELDS.map((field) => report[field].observedAt)
      .filter((value): value is string => value !== null)
      .map(Date.parse)
      .reduce((latest, value) => Math.max(latest, value), 0);
    return this.save({
      tenantId,
      serviceClientId,
      associationVersion: report.association.associationVersion,
      reportType: 'readiness',
      reportKey: 'aggregate',
      orderingValue: observedAt || Date.now(),
      report,
    });
  }

  private parseCursor(cursor: string) {
    if (!/^(0|[1-9]\d*)$/.test(cursor)) {
      throw new BadRequestException('topology cursor must be a canonical decimal sequence');
    }
    const value = Number(cursor);
    if (!Number.isSafeInteger(value)) {
      throw new BadRequestException('topology cursor exceeds the supported sequence range');
    }
    return value;
  }

  private async assertCursorCurrent(tenantId: string, cursor: number) {
    const [earliest, latest] = await Promise.all([
      this.topologyEvents
        .findOne({ tenantId })
        .sort({ seq: 1 })
        .lean<TopologySyncEventEntity | null>()
        .exec(),
      this.topologyEvents
        .findOne({ tenantId })
        .sort({ seq: -1 })
        .lean<TopologySyncEventEntity | null>()
        .exec(),
    ]);
    const minimumCursor = earliest ? earliest.seq - 1 : 0;
    const currentCursor = latest?.seq ?? 0;
    if (cursor < minimumCursor || cursor > currentCursor) {
      throw new GoneException({
        code: 'topology_cursor_expired',
        message: 'Fetch GET /api/topology/snapshot before resuming changes',
        snapshotPath: '/api/topology/snapshot',
        minimumCursor: String(minimumCursor),
      });
    }
  }

  private async save(input: {
    tenantId: string;
    serviceClientId: string;
    associationVersion: number;
    reportType: 'applied' | 'readiness';
    reportKey: string;
    orderingValue: number;
    appliedRevision?: string;
    report: Record<string, unknown>;
  }) {
    const key = {
      tenantId: input.tenantId,
      serviceClientId: input.serviceClientId,
      associationVersion: input.associationVersion,
      reportType: input.reportType,
      reportKey: input.reportKey,
    };
    const current = await this.reports.findOne(key).lean<AiSyncReportEntity | null>().exec();
    if (current && isDeepStrictEqual(current.report, input.report)) {
      return { accepted: true, idempotent: true };
    }

    const orderingFilter: Record<string, unknown> = {
      $or: [{ orderingValue: { $lt: input.orderingValue } }, { orderingValue: { $exists: false } }],
    };
    try {
      await this.reports
        .findOneAndUpdate(
          { ...key, ...orderingFilter },
          {
            $set: {
              orderingValue: input.orderingValue,
              report: input.report,
              receivedAt: new Date(),
              ...(input.appliedRevision !== undefined
                ? { appliedRevision: input.appliedRevision }
                : {}),
            },
            $setOnInsert: key,
          },
          { upsert: true, new: true, setDefaultsOnInsert: true },
        )
        .lean()
        .exec();
      return { accepted: true, idempotent: false };
    } catch (error) {
      if ((error as { code?: number })?.code !== 11000) throw error;
      const latest = await this.reports.findOne(key).lean<AiSyncReportEntity | null>().exec();
      if (latest && isDeepStrictEqual(latest.report, input.report)) {
        return { accepted: true, idempotent: true };
      }
      throw new ConflictException(
        'AI synchronization report is stale or conflicts with an existing revision',
      );
    }
  }
}
