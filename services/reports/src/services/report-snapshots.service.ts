import { ConflictException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, mongo } from 'mongoose';
import { ReportRunEntity } from '../models/report-run.model';
import { reportArtifactSchema, type ReportArtifact } from './report-artifact';
import { buildReportMetricAudit } from './report-metrics';

function legacyRelativeScopeMatches(tenantId: string, reportRunId: string, stored: string, requested: string) {
  const tenantSegment = tenantId.trim().toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 10) || 'tenant';
  if (!new RegExp(`^RPT-${tenantSegment}-IDEM-[a-f0-9]{24}$`).test(reportRunId)) return false;
  try {
    const old = JSON.parse(stored);
    const next = JSON.parse(requested);
    const keys = ['site', 'windowMs', 'locale', 'timezone'];
    const exactKeys = (value: unknown, expected: string[]) => Boolean(value) &&
      typeof value === 'object' && !Array.isArray(value) &&
      Object.keys(value as object).sort().join(',') === expected.sort().join(',');
    if (!exactKeys(old, [...keys, 'from', 'to']) || !exactKeys(next, [...keys, 'mode'])) return false;
    if (next.mode !== 'relative' || !Number.isSafeInteger(old.windowMs) || old.windowMs <= 0 ||
      !Number.isSafeInteger(old.from) || !Number.isSafeInteger(old.to) ||
      old.to <= old.from || old.to - old.from !== old.windowMs) return false;
    if (typeof old.site !== 'string' || !old.site || !['en', 'ar'].includes(old.locale) ||
      typeof old.timezone !== 'string' || !old.timezone) return false;
    if (new Intl.DateTimeFormat('en-US',{timeZone:old.timezone}).resolvedOptions().timeZone !== old.timezone) return false;
    // Both writers already resolve locale/timezone; compatibility must not coerce either identity.
    return keys.every(key => old[key] === next[key]);
  } catch { return false; }
}

@Injectable()
export class ReportSnapshotsService {
  private indexesReady?: Promise<unknown>;
  constructor(@InjectModel(ReportRunEntity.name) private readonly model: Model<ReportRunEntity>) {}

  async read(tenantId: string, reportRunId: string, scope: string) {
    const row = await this.model.findOne({ tenantId, reportRunId }).lean().exec();
    if (row && row.scope !== scope && !legacyRelativeScopeMatches(tenantId, reportRunId, row.scope, scope)) {
      throw new ConflictException('Report retry key belongs to a different report scope');
    }
    return row;
  }

  async freeze(
    tenantId: string,
    reportRunId: string,
    scope: string,
    snapshot: Record<string, unknown>,
  ) {
    // Audit the same explicit-null representation Mongo persists, preserving stored BSON types.
    const bson = mongo.BSON.serialize(snapshot, { ignoreUndefined: false });
    const storedSnapshot = mongo.BSON.deserialize(bson, { promoteValues: false, promoteLongs: false, promoteBuffers: false });
    // Mongoose's native read view promotes numeric values; this view is only used for the audit.
    const readSnapshot = mongo.BSON.deserialize(bson, { promoteValues: true, promoteLongs: true, promoteBuffers: false });
    const frozenSnapshot = storedSnapshot.template && typeof storedSnapshot.template === 'object' && !Array.isArray(storedSnapshot.template)
      ? { ...storedSnapshot, template: { ...storedSnapshot.template, metricAudit: buildReportMetricAudit(readSnapshot, tenantId) } }
      : storedSnapshot;
    // The unique key and insert-only update let concurrent retries agree on one set of facts.
    await (this.indexesReady ??= this.model.createIndexes().catch((error) => {
      this.indexesReady = undefined;
      throw error;
    }));
    try {
      await this.model
        .updateOne(
          { tenantId, reportRunId },
          { $setOnInsert: { tenantId, reportRunId, scope, snapshot: frozenSnapshot, frozenAt: new Date() } },
          { upsert: true },
        )
        .exec();
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
    }
    const row = await this.read(tenantId, reportRunId, scope);
    if (!row) throw new Error('Report snapshot could not be read after persistence');
    return row;
  }

  async saveSummary(tenantId: string, reportRunId: string, summary: string) {
    const row = await this.model
      .findOneAndUpdate(
        { tenantId, reportRunId, summary: { $exists: false } },
        { $set: { summary } },
        { new: true },
      )
      .lean()
      .exec();
    return row ?? this.model.findOne({ tenantId, reportRunId }).lean().exec();
  }

  async readRun(tenantId: string, reportRunId: string) {
    const row = await this.model.findOne({tenantId,reportRunId}).lean().exec();
    if (!row) throw new Error('Frozen report run does not exist');
    return row;
  }

  async listArtifacts(tenantId: string, site: string | undefined, allowedCameraIds: string[]) {
    const allowedScope = { $type: 'array', $ne: [], $not: { $elemMatch: { $nin: allowedCameraIds } } };
    return this.model.find({tenantId, artifact: {$exists: true},
      $or: [
        {'snapshot.accessScope.cameraIds': allowedScope},
        {'snapshot.accessScope': {$exists: false}, 'snapshot.template.siteFacts.scope.cameraIds': allowedScope},
      ],
      ...(site && site !== 'all' ? {'snapshot.template.meta.runContext.site': site} : {})})
      .sort({frozenAt: -1, _id: -1}).limit(50).lean().exec();
  }

  async saveArtifact(tenantId: string, reportRunId: string, artifact: ReportArtifact) {
    const checked = reportArtifactSchema.parse(artifact);
    const saved = await this.model.findOneAndUpdate({tenantId,reportRunId,artifact:{$exists:false}},
      {$set:{artifact:checked}},{new:true}).lean().exec();
    const winner = saved ?? await this.readRun(tenantId,reportRunId);
    if (!winner.artifact || JSON.stringify(reportArtifactSchema.parse(winner.artifact)) !== JSON.stringify(checked))
      throw new ConflictException('Report artifact receipt conflicts with the saved object');
    return winner.artifact;
  }
}
