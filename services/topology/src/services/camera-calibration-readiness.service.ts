import { BadRequestException, ConflictException, Injectable, Optional, ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { InjectModel } from '@nestjs/mongoose';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  CameraCalibrationReadinessIngestSchema,
  type CameraCalibrationReadiness,
  type CameraCalibrationReadinessIngestInput,
} from '@veyviz/shared/dist/domain/camera-calibration';
import type { Model } from 'mongoose';
import { CameraMeasurementWorkSnapshotSchema, MeasurementWorkReadinessAuthoritySchema, type MeasurementWorkReadinessAuthority } from '@veyviz/contracts/dist/ai-measurement-work-v1';
import { AiRuleCriteriaEntity } from '../models/ai-rule-criteria.model';
import { CameraCalibrationEntity } from '../models/camera-calibration.model';
import { CameraCalibrationReadinessEntity, CameraCalibrationAssignmentReadinessEntity } from '../models/camera-calibration-readiness.model';
import { CameraEntity } from '../models/camera.model';
import { TopologySyncEventEntity } from '../models/topology-sync-event.model';
import { resolveCameraByRegistryId } from './camera-registry-lookup';
import { rejectForbiddenContent } from './forbidden-content';

// Deliberately not the same URL pattern the AI-rule guard uses: this one also matches
// after whitespace, so `see rtsp://…` embedded in a sentence is caught here and not there.
// Unifying the two changes what a live guard rejects and needs its own decision.
const URL_LIKE_PATTERN = /(^|\s)(https?|wss?|s3|gs|rtsp|rtsps|data):/i;

@Injectable()
export class CameraCalibrationReadinessService {
  constructor(
    @InjectModel(CameraCalibrationReadinessEntity.name)
    private readonly readinessModel: Model<CameraCalibrationReadinessEntity>,
    @InjectModel(CameraEntity.name)
    private readonly cameraModel: Model<CameraEntity>,
    @InjectModel(CameraCalibrationEntity.name)
    private readonly calibrationModel: Model<CameraCalibrationEntity>,
    @InjectModel(TopologySyncEventEntity.name)
    private readonly syncEventModel: Model<TopologySyncEventEntity>,
    @InjectModel(AiRuleCriteriaEntity.name)
    private readonly criteriaModel: Model<AiRuleCriteriaEntity>,
    @Optional() @InjectModel(CameraCalibrationAssignmentReadinessEntity.name)
    private readonly assignmentReadinessModel?: Model<CameraCalibrationReadinessEntity>,
  ) {}

  async ingest(tenantId: string, input: unknown, assignmentAuthority?: unknown) {
    const body = this.parseInput(input);
    const authority = assignmentAuthority === undefined ? undefined : MeasurementWorkReadinessAuthoritySchema.parse(assignmentAuthority);
    if (authority && (authority.fence.tenantId !== tenantId || authority.fence.registryId !== body.registryId ||
      authority.fence.state !== 'active' || Date.parse(authority.fence.expiresAt) <= Date.now() ||
      authority.calibrationVersion !== body.calibrationVersion || authority.streamVariant !== body.streamVariant ||
      body.workerId !== authority.fence.publisherId))
      throw new BadRequestException('Readiness does not acknowledge the current assignment');
    const camera = await this.resolveCamera(tenantId, body.registryId);
    if (
      body.siteId !== camera.siteId ||
      body.agentId !== camera.agentId ||
      body.cameraId !== camera.cameraId ||
      (body.tenantId !== undefined && body.tenantId !== tenantId)
    ) {
      throw new BadRequestException('Readiness identity does not match the registered camera');
    }
    if (
      Date.parse(body.checkedAt) > Date.now() ||
      (body.appliedAt === undefined) !== (body.processorGeneration === undefined) ||
      (body.appliedAt &&
        (Date.parse(body.appliedAt) > Date.now() ||
          Date.parse(body.appliedAt) > Date.parse(body.checkedAt)))
    ) {
      throw new BadRequestException(
        'Application receipt requires generation and a non-future effective time',
      );
    }
    const published = await this.findLatestPublished(tenantId, camera.id);
    this.assertReadinessReport(body, published);
    const identifiedRules = (body.ruleReadiness ?? []).filter(
      (rule) =>
        rule.status === 'ready' &&
        (rule.criteriaRevisionId !== undefined || rule.criteriaHash !== undefined),
    );
    if (identifiedRules.length) {
      const criteria = await this.criteriaModel
        .find({
          tenantId,
          siteId: camera.siteId,
          registryId: camera.id,
          cameraId: camera.cameraId,
          calibrationVersion: body.calibrationVersion,
          active: true,
          $or: identifiedRules.map(({ ruleId, geometryId, intent }) => ({
            ruleId,
            geometryId,
            intent,
          })),
        })
        .limit(500)
        .lean<AiRuleCriteriaEntity[]>()
        .exec();
      for (const rule of identifiedRules) {
        const owner = criteria.find(
          (row) =>
            row.ruleId === rule.ruleId &&
            row.geometryId === rule.geometryId &&
            row.intent === rule.intent,
        );
        if (
          !owner ||
          (rule.criteriaRevisionId !== undefined &&
            rule.criteriaRevisionId !== owner.criteriaRevisionId) ||
          (rule.criteriaHash !== undefined && rule.criteriaHash !== owner.criteriaHash)
        ) {
          throw new BadRequestException(
            'Ready rule criteria identity must match the active owner criteria; refresh criteria before reporting ready',
          );
        }
      }
    }
    if (body.appliedAt) {
      const cursor = Number(body.topologyCursor);
      const publication =
        published &&
        (await this.syncEventModel
          .findOne({
            tenantId,
            $or: [
              {
                entityId: published.id,
                entityVersion: published.calibrationVersion,
                type: 'topology.cameraCalibration.upsert',
              },
              {
                entityType: 'aiRuleCriteria',
                'payload.registryId': camera.id,
                'payload.calibrationVersion': published.calibrationVersion,
              },
              {
                entityType: 'aiRuleCriteria',
                'tombstone.registryId': camera.id,
                'tombstone.calibrationVersion': published.calibrationVersion,
              },
            ],
          })
          .sort({ seq: -1 })
          .lean<TopologySyncEventEntity>()
          .exec());
      const latest = await this.syncEventModel
        .findOne({ tenantId })
        .sort({ seq: -1 })
        .lean<TopologySyncEventEntity>()
        .exec();
      if (
        !latest ||
        cursor > latest.seq ||
        body.status !== 'ready' ||
        !/^\d+$/.test(body.topologyCursor) ||
        !Number.isSafeInteger(cursor) ||
        !publication ||
        cursor < publication.seq
      ) {
        throw new BadRequestException(
          'Application receipt must acknowledge the published calibration cursor',
        );
      }
    }

    const receivedAt = new Date();
    const record = {
      tenantId,
      siteId: camera.siteId,
      agentId: camera.agentId,
      cameraId: camera.cameraId,
      registryId: camera.id,
      status: body.status,
      calibrationVersion: body.calibrationVersion,
      topologyCursor: body.topologyCursor,
      streamVariant: body.streamVariant,
      checkedAt: new Date(body.checkedAt),
      ...(body.appliedAt
        ? { appliedAt: new Date(body.appliedAt), processorGeneration: body.processorGeneration }
        : {}),
      receivedAt,
      errors: body.errors ?? [],
      warnings: body.warnings ?? [],
      ruleReadiness: body.ruleReadiness ?? [],
      workerId: body.workerId,
      sourceSystem: body.sourceSystem,
      modelVersion: body.modelVersion,
      ...(authority ? { assignmentId: authority.fence.assignmentId, workGeneration: authority.fence.workGeneration,
        publisherId: authority.fence.publisherId, measurementBindingIds: authority.fence.measurementBindingIds,
        assignmentExpiresAt: new Date(authority.fence.expiresAt), assignmentProjectionSeq: authority.projectionSeq,
        writerFenceAckId: authority.authorityEventId } : {}),
    };

    const reportHash = createHash('sha256')
      .update(
        JSON.stringify(
          Object.fromEntries(Object.entries(record).filter(([key]) => key !== 'receivedAt')),
        ),
      )
      .digest('hex');
    if(authority && !this.assignmentReadinessModel)throw new ServiceUnavailableException('Assignment readiness owner unavailable');
    const target = authority ? this.assignmentReadinessModel! : this.readinessModel;
    const saved = await target
      .findOneAndUpdate(
        {
          tenantId,
          registryId: camera.id,
          calibrationVersion: body.calibrationVersion,
          streamVariant: body.streamVariant,
          assignmentId: authority?.fence.assignmentId ?? null,
          workGeneration: authority?.fence.workGeneration ?? null,
          $or: [
            { checkedAt: { $lt: new Date(body.checkedAt) } },
            { checkedAt: { $exists: false } },
            { checkedAt: new Date(body.checkedAt), reportHash },
          ],
        },
        {
          $set: { ...record, reportHash },
          ...(!body.appliedAt ? { $unset: { appliedAt: 1, processorGeneration: 1 } } : {}),
        },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      )
      .lean<CameraCalibrationReadinessEntity>()
      .exec()
      .catch((error) => {
        if (error?.code === 11000)
          throw new ConflictException('A newer processor report is already recorded');
        throw error;
      });

    return { data: this.toReadiness(saved) };
  }

  /** Caller supplies a fresh owner-resolved complete assignment set, never report-body authority. */
  async getForAssignments(tenantId: string, registryId: string, expected: readonly MeasurementWorkReadinessAuthority[]) {
    if (expected.length > 256) throw new BadRequestException('Too many expected assignments');
    await this.resolveCamera(tenantId, registryId);
    const authorities = expected.map(value => MeasurementWorkReadinessAuthoritySchema.parse(value));
    const seen = new Set<string>();
    for (const authority of authorities) {
      const key = `${authority.fence.assignmentId}:${authority.streamVariant}`;
      if (authority.fence.tenantId !== tenantId || authority.fence.registryId !== registryId || seen.has(key))
        throw new BadRequestException('Expected assignment scope is invalid');
      seen.add(key);
    }
    if(authorities.length && !this.assignmentReadinessModel)throw new ServiceUnavailableException('Assignment readiness owner unavailable');
    const rows = authorities.length ? await this.assignmentReadinessModel!.aggregate<{ row: CameraCalibrationReadinessEntity }>([
      { $match: { tenantId, registryId, $or: authorities.map(a => ({ assignmentId: a.fence.assignmentId,
        workGeneration: a.fence.workGeneration, streamVariant: a.streamVariant, calibrationVersion: a.calibrationVersion })) } },
      { $sort: { checkedAt: -1, receivedAt: -1, _id: -1 } },
      { $group: { _id: { assignmentId: '$assignmentId', streamVariant: '$streamVariant' }, row: { $first: '$$ROOT' } } },
      { $limit: 257 },
    ]).option({ maxTimeMS: 2000 }).exec() : [];
    const items = authorities.map(authority => {
      const row = rows.find(({row}) => row.assignmentId === authority.fence.assignmentId && row.streamVariant === authority.streamVariant)?.row;
      const ready = !!row && assignmentReceiptMatches(row, authority);
      return { assignmentId: authority.fence.assignmentId, workGeneration: authority.fence.workGeneration,
        publisherId: authority.fence.publisherId, streamVariant: authority.streamVariant,
        status: ready ? 'ready' as const : row ? 'stale' as const : 'missing' as const,
        receipt: row ? this.toReadiness(row) : null };
    });
    const count = items.filter(item => item.status === 'ready').length;
    return { data: { status: items.length > 0 && count === items.length ? 'ready' : count ? 'partially_ready' : 'stale', items } };
  }

  async getForAssignmentSnapshot(tenantId: string, registryId: string, input: unknown, streamVariant: MeasurementWorkReadinessAuthority['streamVariant']) {
    const {data:snapshot}=CameraMeasurementWorkSnapshotSchema.parse(input);
    if(snapshot.tenantId!==tenantId||snapshot.registryId!==registryId) throw new BadRequestException('Assignment snapshot scope mismatch');
    const covered=snapshot.assignments.flatMap(item=>item.measurementBindingIds).sort();
    if(JSON.stringify(covered)!==JSON.stringify(snapshot.measurementBindingIds)) throw new BadRequestException('Assignment snapshot coverage is incomplete');
    const expected=snapshot.assignments.filter(item=>item.status==='active').map(item=>{
      if(!item.authority) throw new BadRequestException('Active assignment lacks current authority');
      return {...item.authority,streamVariant};
    });
    const result=await this.getForAssignments(tenantId,registryId,expected);
    const items=snapshot.assignments.map(item=>({assignmentId:item.assignmentId,measurementBindingIds:item.measurementBindingIds,
      workGeneration:item.workGeneration,pendingWriterAck:item.pendingWriterAck,
      status:item.status==='active'?result.data.items.find(row=>row.assignmentId===item.assignmentId)?.status??'missing':'stale',
      authorityStatus:item.status}));
    const ready=items.filter(item=>item.status==='ready').length;
    return {data:{status:items.length>0&&ready===items.length?'ready':ready?'partially_ready':'stale',items}};
  }

  async getForCamera(tenantId: string, registryId: string, managed=false) {
    const camera = await this.resolveCamera(tenantId, registryId);
    const [published, rows] = await Promise.all([
      this.findLatestPublished(tenantId, camera.id),
      this.readinessModel
        .find({ tenantId, registryId: camera.id,assignmentId:null })
        .sort({ receivedAt: -1 })
        .limit(20)
        .lean<CameraCalibrationReadinessEntity[]>()
        .exec(),
    ]);
    const items = rows.map((row) => {
      const receipt=this.toReadiness(row);
      return managed?{...receipt,status:'stale' as const,warnings:[...receipt.warnings,{code:'legacy_receipt_unknown',message:'A camera-wide legacy receipt cannot confirm the current split assignments'}]}:receipt;
    });
    const latest = items[0] ?? null;
    const publishedVersion = published?.calibrationVersion ?? null;
    const latestForPublished =
      publishedVersion == null
        ? null
        : (items.find((item) => item.calibrationVersion === publishedVersion) ?? null);

    return {
      data: {
        latest,
        latestForPublished,
        publishedCalibrationVersion: publishedVersion,
        items,
      },
    };
  }

  /** Legacy camera summary is ready only when the complete owner-resolved assignment set is ready. */
  async getForManagedCamera(tenantId:string,registryId:string,input:unknown){
    const snapshot=CameraMeasurementWorkSnapshotSchema.parse(input);
    const current=await this.getForCurrentAssignmentSnapshot(tenantId,registryId,snapshot);
    const published=await this.findLatestPublished(tenantId,registryId);
    if(!published?.frame?.streamVariant)throw new ServiceUnavailableException('Current readiness calibration unavailable');
    const expected=snapshot.data.assignments.filter(item=>item.status==='active'&&item.authority)
      .map(item=>({...item.authority!,streamVariant:published.frame.streamVariant}));
    const resolved=await this.getForAssignments(tenantId,registryId,expected);
    const receipts=resolved.data.items.map(item=>item.receipt).filter((item):item is NonNullable<typeof item>=>item!==null);
    if(!receipts.length)return {data:{latest:null,latestForPublished:null,publishedCalibrationVersion:published.calibrationVersion,items:[]}};
    const rules=receipts.flatMap(item=>item.ruleReadiness);
    if(rules.length>500)throw new ServiceUnavailableException('Combined readiness evidence exceeds complete bound');
    const {workerId:_workerId,processorGeneration:_processorGeneration,sourceSystem:_sourceSystem,modelVersion:_modelVersion,...first}=receipts[0];
    const allReady=current.data.status==='ready'&&receipts.length===snapshot.data.assignments.length;
    const latest={...first,status:allReady?'ready' as const:'stale' as const,ruleReadiness:rules,errors:receipts.flatMap(item=>item.errors),
      checkedAt:receipts.map(item=>item.checkedAt).sort()[0],
      ...(allReady&&receipts.every(item=>item.appliedAt)?{appliedAt:receipts.map(item=>item.appliedAt!).sort()[0]}:{appliedAt:undefined}),
      warnings:allReady?receipts.flatMap(item=>item.warnings):[...receipts.flatMap(item=>item.warnings),{code:'assignment_readiness_incomplete',message:'Not every current assignment has an applied readiness receipt'}]};
    return {data:{latest,latestForPublished:latest,publishedCalibrationVersion:published.calibrationVersion,items:[latest]}};
  }

  async getForCurrentAssignmentSnapshot(tenantId:string,registryId:string,input:unknown){
    const snapshot=CameraMeasurementWorkSnapshotSchema.parse(input);
    const published=await this.findLatestPublished(tenantId,registryId);
    if(!published||published.calibrationVersion!==snapshot.data.calibrationVersion||!published.frame?.streamVariant)
      throw new ServiceUnavailableException('Current readiness calibration unavailable');
    const result=await this.getForAssignmentSnapshot(tenantId,registryId,snapshot,published.frame.streamVariant);
    const legacy=await this.readinessModel.findOne({tenantId,registryId,assignmentId:null,calibrationVersion:published.calibrationVersion,streamVariant:published.frame.streamVariant}).lean().exec();
    return {data:{...result.data,registryId,calibrationVersion:snapshot.data.calibrationVersion,projectionSeq:snapshot.data.projectionSeq,
      items:result.data.items.map(item=>({...item,...(item.authorityStatus==='missing'&&legacy?{readinessReason:'legacy_receipt_unknown'}:{})}))}};
  }

  private parseInput(input: unknown): CameraCalibrationReadinessIngestInput {
    const parsed = CameraCalibrationReadinessIngestSchema.safeParse(input);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'invalid camera calibration readiness report',
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }
    this.rejectForbiddenReadinessContent(parsed.data);
    return parsed.data;
  }

  private assertReadinessReport(
    body: CameraCalibrationReadinessIngestInput,
    published: CameraCalibrationEntity | null,
  ) {
    if (body.status === 'ready') {
      if (body.calibrationVersion == null) {
        throw new BadRequestException('calibrationVersion is required when readiness is ready');
      }
      if (
        !published?.calibrationVersion ||
        body.calibrationVersion !== published.calibrationVersion
      ) {
        throw new BadRequestException('calibrationVersion does not match published calibration');
      }
    }

    if (
      body.status === 'blocked' &&
      body.calibrationVersion == null &&
      (!body.topologyCursor || !body.errors?.length)
    ) {
      throw new BadRequestException(
        'blocked readiness without calibrationVersion requires topologyCursor and errors',
      );
    }
  }

  private async resolveCamera(tenantId: string, registryId: string): Promise<CameraEntity> {
    return resolveCameraByRegistryId(this.cameraModel, tenantId, registryId);
  }

  private async findLatestPublished(tenantId: string, registryId: string) {
    return this.calibrationModel
      .findOne({ tenantId, registryId, status: 'published' })
      .sort({ calibrationVersion: -1 })
      .lean<CameraCalibrationEntity>()
      .exec();
  }

  private toReadiness(row: CameraCalibrationReadinessEntity): CameraCalibrationReadiness {
    return {
      tenantId: row.tenantId,
      siteId: row.siteId,
      agentId: row.agentId,
      cameraId: row.cameraId,
      registryId: row.registryId,
      status: row.status,
      calibrationVersion: row.calibrationVersion ?? null,
      topologyCursor: row.topologyCursor,
      streamVariant: row.streamVariant,
      checkedAt: this.toIsoString(row.checkedAt),
      ...(row.appliedAt
        ? {
            appliedAt: this.toIsoString(row.appliedAt),
            processorGeneration: row.processorGeneration,
          }
        : {}),
      receivedAt: this.toIsoString(row.receivedAt),
      errors: row.errors ?? [],
      warnings: row.warnings ?? [],
      ruleReadiness: row.ruleReadiness ?? [],
      workerId: row.workerId,
      sourceSystem: row.sourceSystem,
      modelVersion: row.modelVersion,
    };
  }

  private toIsoString(value: Date | string): string {
    if (value instanceof Date) return value.toISOString();
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString();
  }

  private rejectForbiddenReadinessContent(value: unknown) {
    rejectForbiddenContent(value, {
      urlLikePattern: URL_LIKE_PATTERN,
      fieldLabel: 'readiness',
    });
  }
}

export function assignmentReceiptMatches(row: CameraCalibrationReadinessEntity, authority: MeasurementWorkReadinessAuthority, now = Date.now()) {
  const fence = authority.fence;
  return fence.state === 'active' && Date.parse(fence.expiresAt) > now && row.tenantId === fence.tenantId &&
    row.registryId === fence.registryId && row.assignmentId === fence.assignmentId && row.workGeneration === fence.workGeneration &&
    row.publisherId === fence.publisherId && row.calibrationVersion === authority.calibrationVersion && row.streamVariant === authority.streamVariant &&
    row.writerFenceAckId === authority.authorityEventId && row.assignmentProjectionSeq === authority.projectionSeq &&
    JSON.stringify(row.measurementBindingIds) === JSON.stringify(fence.measurementBindingIds) &&
    !!row.assignmentExpiresAt && new Date(row.assignmentExpiresAt).getTime() === Date.parse(fence.expiresAt) &&
    row.status === 'ready' && !!row.appliedAt && !!row.processorGeneration &&
    Number.isFinite(new Date(row.appliedAt).getTime()) && new Date(row.appliedAt).getTime() <= now;
}
