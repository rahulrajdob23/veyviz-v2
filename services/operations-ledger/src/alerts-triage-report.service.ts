import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { AlertTriageEventSchema } from '@veyviz/contracts';
import { createHash } from 'node:crypto';
import type { Model } from 'mongoose';
import { OperationsAlertTriageTransitionEntity } from './models/operations-alert-triage-transition.model';

export type AlertsTriageReportInput = {
  tenantId: string;
  siteId?: string;
  from?: string;
  to?: string;
  allowedCameraIds?: string[];
  areaId?: string;
  areaIds?: string[];
  cursor?: string;
  limit?: number;
};

// Called only after the existing Ledger report authority and settings gates.
@Injectable()
export class AlertsTriageReportService {
  constructor(
    @InjectModel(OperationsAlertTriageTransitionEntity.name)
    private readonly transitions: Model<OperationsAlertTriageTransitionEntity>,
  ) {}

  async read(input: AlertsTriageReportInput) {
    if (!input.tenantId?.trim() || !Array.isArray(input.allowedCameraIds) ||
        input.allowedCameraIds.some(id => typeof id !== 'string' || !id.trim())) {
      throw new ForbiddenException('ALERT_TRIAGE_REPORT_CAMERA_SCOPE_REQUIRED');
    }
    // Operational areas and alert zones are different owners; never guess their relationship.
    if (input.areaId || input.areaIds?.length) {
      throw new BadRequestException('ALERT_TRIAGE_REPORT_AREA_FILTER_UNSUPPORTED');
    }
    const from = input.from ? Date.parse(input.from) : NaN;
    const to = input.to ? Date.parse(input.to) : NaN;
    const limit = input.limit ?? 50;
    if (!Number.isFinite(from) || !Number.isFinite(to) || from > to ||
        !Number.isInteger(limit) || limit < 1 || limit > 200) {
      throw new BadRequestException('INVALID_ALERT_TRIAGE_REPORT_WINDOW_OR_LIMIT');
    }
    const allowedCameraIds = [...new Set(input.allowedCameraIds)].sort();
    const filter = {
      tenantId: input.tenantId,
      cameraId: { $in: allowedCameraIds },
      ...(input.siteId ? { siteId: input.siteId } : {}),
      occurredAt: { $gte: from, $lte: to },
    };
    const binding = createHash('sha256').update(JSON.stringify(filter)).digest('hex');
    let after: Record<string, unknown> | undefined;
    if (input.cursor) {
      try {
        if (input.cursor.length > 8192) throw new Error();
        const value = JSON.parse(Buffer.from(input.cursor, 'base64url').toString('utf8'));
        if (!value || Object.keys(value).length !== 3 || value.binding !== binding ||
            !Number.isSafeInteger(value.occurredAt) || value.occurredAt < from || value.occurredAt > to ||
            typeof value.transitionId !== 'string' || !value.transitionId || value.transitionId.length > 200) throw new Error();
        after = { $or: [
          { occurredAt: { $lt: value.occurredAt } },
          { occurredAt: value.occurredAt, transitionId: { $lt: value.transitionId } },
        ] };
      } catch { throw new BadRequestException('INVALID_ALERT_TRIAGE_REPORT_CURSOR'); }
    }
    const [summaryRows, rows] = await Promise.all([
      this.transitions.aggregate<{
        totalTransitions: number; incidentCount: number; acknowledgedTransitions: number;
        resolvedTransitions: number; latestOccurredAt: number;
      }>([
        { $match: filter },
        { $group: {
          _id: '$incidentId', totalTransitions: { $sum: 1 },
          acknowledgedTransitions: { $sum: { $cond: [{ $eq: ['$event.triageStatus', 'acknowledged'] }, 1, 0] } },
          resolvedTransitions: { $sum: { $cond: [{ $eq: ['$event.triageStatus', 'resolved'] }, 1, 0] } },
          latestOccurredAt: { $max: '$occurredAt' },
        } },
        { $group: {
          _id: null, totalTransitions: { $sum: '$totalTransitions' }, incidentCount: { $sum: 1 },
          acknowledgedTransitions: { $sum: '$acknowledgedTransitions' },
          resolvedTransitions: { $sum: '$resolvedTransitions' }, latestOccurredAt: { $max: '$latestOccurredAt' },
        } },
        { $project: { _id: 0 } },
      ]).allowDiskUse(true).exec(),
      this.transitions.find(after ? { $and: [filter, after] } : filter)
        .sort({ occurredAt: -1, transitionId: -1 }).limit(limit + 1).lean().exec(),
    ]);
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      section: 'alerts_triage' as const,
      window: { from, to },
      generatedAt: Date.now(),
      projectionFreshness: 'eventual' as const,
      summary: summaryRows[0] ?? {
        totalTransitions: 0, incidentCount: 0, acknowledgedTransitions: 0,
        resolvedTransitions: 0, latestOccurredAt: null,
      },
      items: page.map(row => AlertTriageEventSchema.parse(row.event)),
      hasMore,
      nextCursor: hasMore && last ? Buffer.from(JSON.stringify({
        binding, occurredAt: last.occurredAt, transitionId: last.transitionId,
      })).toString('base64url') : null,
    };
  }
}
