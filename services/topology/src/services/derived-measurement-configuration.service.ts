import {RuntimeConfigDeviceIdentitySource} from './runtime-config-device-identity.source';
import { Injectable, Optional, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { createHash } from 'node:crypto';
import { CameraEntity } from '../models/camera.model';
import { CameraCalibrationEntity } from '../models/camera-calibration.model';
import { CameraCalibrationReadinessEntity, CameraCalibrationAssignmentReadinessEntity } from '../models/camera-calibration-readiness.model';
import { AgentEntity } from '../models/agent.model';
import { ZoneEntity } from '../models/zone.model';
import { MeasurementConfigProjectionOutboxEntity } from '../models/drawing-revisions.model';
import { MeasurementConfigProjectionV2Schema } from '@veyviz/shared/dist/domain/measurement-v2';
import { MeasurementWorkReadinessAuthoritySchema, type MeasurementWorkReadinessAuthority } from '@veyviz/contracts/dist/ai-measurement-work-v1';
import { assignmentReceiptMatches } from './camera-calibration-readiness.service';

type ManagedBinding={registryId:string;measurementBindingId:string};
const MAX_SOURCES = 4096;
type IssuedProjection = Pick<MeasurementConfigProjectionOutboxEntity, 'tenantId' | 'registryId' | 'calibrationVersion' | 'projectionSeq' | 'projection'>;
type Area = { cameraId: string; areaId: string; label: string; calibrationVersion: number; calibrationId: string; objectClass: 'person'; effectiveFrom: string;
  measurementV2?: { measurementBindingId: string; bindingRevisionId: string; bindingHash: string; projectionSeq: number } };
type Boundary = { id: string; label: string; assignments: { cameraId: string; boundaryId: string }[]; scope: { kind: 'site' | 'floor' | 'named_area'; id: string; label: string }; configurationVersion: string };

/** A projection of applied configuration, never a second writable list of counting sources. */
@Injectable()
export class DerivedMeasurementConfigurationService {
  constructor(
    @InjectModel(CameraEntity.name) private readonly cameras: Model<CameraEntity>,
    @InjectModel(CameraCalibrationEntity.name) private readonly calibrations: Model<CameraCalibrationEntity>,
    @InjectModel(CameraCalibrationReadinessEntity.name) private readonly readiness: Model<CameraCalibrationReadinessEntity>,
    @InjectModel(AgentEntity.name) private readonly agents: Model<AgentEntity>,
    @InjectModel(ZoneEntity.name) private readonly zones: Model<ZoneEntity>,
    @InjectModel(MeasurementConfigProjectionOutboxEntity.name) private readonly projections: Model<MeasurementConfigProjectionOutboxEntity>,
    @Optional() private readonly assignmentSource?:RuntimeConfigDeviceIdentitySource,
    @Optional() @InjectModel(CameraCalibrationAssignmentReadinessEntity.name) private readonly assignmentReadiness?:Model<CameraCalibrationReadinessEntity>,
  ) {}

  /** Actual site-fact callers use fresh bounded owner snapshots; no per-assignment RPC or empty-on-failure fallback. */
  async readWithCurrentAssignments(tenantId:string,siteId:string){
    const cameras=await this.cameras.find({tenantId,siteId}).limit(MAX_SOURCES+1).lean<CameraEntity[]>().exec();
    if(cameras.length>MAX_SOURCES)throw new ServiceUnavailableException('Counting source limit exceeded');
    if(!cameras.length)return {areas:[] as Area[],boundarySets:[] as Boundary[]};
    if(!this.assignmentSource)throw new ServiceUnavailableException('Current measurement assignment source unavailable');
    const ids=cameras.map(camera=>camera.id);
    const published=await this.calibrations.aggregate<{row:CameraCalibrationEntity}>([
      {$match:{tenantId,siteId,registryId:{$in:ids},status:'published'}},{$sort:{registryId:1,calibrationVersion:-1}},
      {$group:{_id:'$registryId',row:{$first:'$$ROOT'}}},{$limit:MAX_SOURCES+1},
    ]).option({maxTimeMS:2000}).exec();
    if(published.length>MAX_SOURCES)throw new ServiceUnavailableException('Counting calibration limit exceeded');
    const records=published.map(item=>item.row);
    if(!records.length)return {areas:[] as Area[],boundarySets:[] as Boundary[]};
    const issued=await this.projections.aggregate<{row:IssuedProjection}>([
      {$match:{tenantId,$or:records.map(record=>({registryId:record.registryId,calibrationVersion:record.calibrationVersion}))}},
      {$sort:{registryId:1,projectionSeq:-1}},{$group:{_id:'$registryId',row:{$first:'$$ROOT'}}},{$limit:MAX_SOURCES+1},
    ]).option({maxTimeMS:2000}).exec();
    const configurations=records.map(record=>{
      const raw=issued.find(item=>item.row.registryId===record.registryId)?.row.projection??record.measurementConfigProjection;
      const parsed=MeasurementConfigProjectionV2Schema.safeParse(raw);
      if(!parsed.success||parsed.data.tenantId!==tenantId||parsed.data.siteId!==siteId||parsed.data.registryId!==record.registryId||parsed.data.calibrationVersion!==record.calibrationVersion)
        throw new ServiceUnavailableException('Current counting binding configuration unavailable');
      return {record,projection:parsed.data};
    }).sort((a,b)=>a.record.registryId<b.record.registryId?-1:a.record.registryId>b.record.registryId?1:0);
    const expected:MeasurementWorkReadinessAuthority[]=[],managed:ManagedBinding[]=[],zero:string[]=[];
    let batch:{registryId:string;measurementBindingIds:string[]}[]=[],size=0;
    const flush=async()=>{
      if(!batch.length)return;
      const reply=await this.assignmentSource!.loadMeasurementWorkSnapshots(tenantId,batch);
      for(const snapshot of reply.data.snapshots){
        const configured=configurations.find(item=>item.record.registryId===snapshot.registryId)!;
        if(snapshot.calibrationVersion!==configured.projection.calibrationVersion||snapshot.projectionSeq!==configured.projection.projectionSeq)
          throw new ServiceUnavailableException('Counting configuration changed; refresh');
        if(snapshot.legacyEligible!==true)zero.push(snapshot.registryId);
        for(const item of snapshot.assignments){
          if(item.assignmentId)for(const id of item.measurementBindingIds)managed.push({registryId:snapshot.registryId,measurementBindingId:id});
          if(item.status==='active'&&item.authority)expected.push({...item.authority,streamVariant:configured.record.frame.streamVariant});
        }
      }
      batch=[];size=0;
    };
    for(const configured of configurations){
      const scope={registryId:configured.record.registryId,measurementBindingIds:configured.projection.bindings.filter(binding=>binding.enabled).map(binding=>binding.measurementBindingId).sort()};
      if(batch.length>=128||size+scope.measurementBindingIds.length>4096)await flush();
      batch.push(scope);size+=scope.measurementBindingIds.length;
    }
    await flush();
    return this.read(tenantId,siteId,expected,managed,zero);
  }

  async read(tenantId: string, siteId: string, expectedAssignments: readonly MeasurementWorkReadinessAuthority[] = [], managedBindings: readonly ManagedBinding[] = [], zeroEnabledManagedRegistryIds: readonly string[] = []) {
    const cameras = await this.cameras.find({ tenantId, siteId }).limit(MAX_SOURCES + 1).lean<CameraEntity[]>().exec();
    if (cameras.length > MAX_SOURCES) throw new ServiceUnavailableException('Counting source limit exceeded');
    if (!cameras.length) return { areas: [] as Area[], boundarySets: [] as Boundary[] };
    const ids = cameras.map(camera => camera.id);
    if (expectedAssignments.length > MAX_SOURCES) throw new ServiceUnavailableException('Assignment limit exceeded');
    const expected = expectedAssignments.map(value => MeasurementWorkReadinessAuthoritySchema.parse(value));
    if (expected.some(a => a.fence.tenantId !== tenantId || !ids.includes(a.fence.registryId)) || managedBindings.some(key=>!ids.includes(key.registryId)) || zeroEnabledManagedRegistryIds.some(id=>!ids.includes(id))) throw new ServiceUnavailableException('Assignment scope mismatch');
    // One bounded batch per owner collection; no per-camera RPC and no observation-history scan.
    const managedCameras=new Set([...managedBindings.map(item=>item.registryId),...zeroEnabledManagedRegistryIds]);
    const legacyIds=ids.filter(id=>!managedCameras.has(id));
    const legacy = legacyIds.length ? await this.readiness.aggregate<{row:CameraCalibrationReadinessEntity}>([
      {$match:{tenantId,siteId,registryId:{$in:legacyIds}}},{$sort:{registryId:1,streamVariant:1,checkedAt:-1,receivedAt:-1,_id:-1}},
      {$group:{_id:{registryId:'$registryId',streamVariant:'$streamVariant'},row:{$first:'$$ROOT'}}},{$limit:MAX_SOURCES+1},
    ]).option({maxTimeMS:2000}).exec() : [];
    if(expected.length&&!this.assignmentReadiness)throw new ServiceUnavailableException('Assignment readiness owner unavailable');
    const managed = expected.length ? await this.assignmentReadiness!.aggregate<{row:CameraCalibrationReadinessEntity}>([
      {$match:{tenantId,siteId,$or:expected.map(a=>({registryId:a.fence.registryId,assignmentId:a.fence.assignmentId,
        workGeneration:a.fence.workGeneration,streamVariant:a.streamVariant,calibrationVersion:a.calibrationVersion}))}},
      {$sort:{registryId:1,assignmentId:1,workGeneration:1,streamVariant:1,checkedAt:-1,receivedAt:-1,_id:-1}},
      {$group:{_id:{registryId:'$registryId',assignmentId:'$assignmentId',workGeneration:'$workGeneration',streamVariant:'$streamVariant'},row:{$first:'$$ROOT'}}},
      {$limit:MAX_SOURCES+1},
    ]).option({maxTimeMS:2000}).exec() : [];
    const receipts=[...legacy.map(item=>item.row),...managed.map(item=>item.row)];
    if(receipts.length>MAX_SOURCES)throw new ServiceUnavailableException('Counting receipt limit exceeded');
    const active=receipts.filter(receipt=>receipt.assignmentId?expected.some(authority=>assignmentReceiptMatches(receipt,authority)):!managedCameras.has(receipt.registryId));
    if (!active.length) return { areas: [] as Area[], boundarySets: [] as Boundary[] };
    const records = await this.calibrations.find({ tenantId, siteId, status: 'published', $or: active.map(receipt => ({ registryId: receipt.registryId, calibrationVersion: receipt.calibrationVersion })) })
      .limit(MAX_SOURCES + 1).lean<CameraCalibrationEntity[]>().exec();
    if (records.length > MAX_SOURCES) throw new ServiceUnavailableException('Counting calibration limit exceeded');
    const floorIds = [...new Set(records.flatMap(record => [...record.entranceLines, ...record.perimeterPolygons].flatMap(geometry => geometry.measurementTarget ? [geometry.measurementTarget.floorId] : [])))];
    const floors = await this.agents.find({ tenantId, siteId, id: { $in: floorIds } }).lean<AgentEntity[]>().exec();
    const zones = await this.zones.find({ tenantId, floorId: { $in: floors.map(floor => floor.id) } }).limit(MAX_SOURCES + 1).lean<ZoneEntity[]>().exec();
    if (zones.length > MAX_SOURCES) throw new ServiceUnavailableException('Counting location limit exceeded');
    // Latest issued projection per applied calibration, not the historical compiled snapshot.
    const projections = await this.projections.aggregate<{ row: IssuedProjection }>([
      { $match: { tenantId, registryId: { $in: ids }, $or: active.map(receipt => ({ registryId: receipt.registryId, calibrationVersion: receipt.calibrationVersion })) } },
      { $sort: { registryId: 1, calibrationVersion: 1, projectionSeq: -1 } },
      { $group: { _id: { registryId: '$registryId', calibrationVersion: '$calibrationVersion' }, row: { $first: '$$ROOT' } } },
      { $limit: MAX_SOURCES + 1 },
    ]).option({ maxTimeMS: 2000 }).exec();
    if (projections.length > MAX_SOURCES) throw new ServiceUnavailableException('Counting projection limit exceeded');
    return deriveMeasurementSources(cameras, records, active, { floors, zones }, projections.map(item => item.row), expected, managedBindings,zeroEnabledManagedRegistryIds);
  }
}

export function deriveMeasurementSources(cameras: CameraEntity[], records: CameraCalibrationEntity[], receipts: CameraCalibrationReadinessEntity[], locations?: { floors: AgentEntity[]; zones: ZoneEntity[] }, projections: IssuedProjection[] = [], expectedAssignments: readonly MeasurementWorkReadinessAuthority[] = [], managedBindings: readonly ManagedBinding[] = [], zeroEnabledManagedRegistryIds: readonly string[] = []) {
  const areas: Area[] = [];
  const boundarySets: Boundary[] = [];
  const versions = new Map<string, string[]>();
  for (const calibration of records) {
    const camera = cameras.find(item => item.id === calibration.registryId && item.tenantId === calibration.tenantId && item.siteId === calibration.siteId && item.agentId === calibration.agentId && item.cameraId === calibration.cameraId);
    const scoped = expectedAssignments.filter(a => a.fence.tenantId === calibration.tenantId && a.fence.registryId === calibration.registryId);
    const eligible = receipts.filter(item => item.registryId === calibration.registryId && item.tenantId === calibration.tenantId && item.siteId === calibration.siteId && item.calibrationVersion === calibration.calibrationVersion && item.streamVariant === calibration.frame.streamVariant &&
      (item.assignmentId ? scoped.some(a => assignmentReceiptMatches(item, a)) : !zeroEnabledManagedRegistryIds.includes(calibration.registryId)));
    if (!camera || camera.permitted === false || calibration.status !== 'published' || !calibration.calibrationVersion) continue;
    const ready = (id: string, ruleId: string | undefined, kind: 'count' | 'line_crossing', bindingId?: string) => eligible.find(receipt =>
      receipt.status === 'ready' && receipt.appliedAt && receipt.processorGeneration && Number.isFinite(new Date(receipt.appliedAt).getTime()) && new Date(receipt.appliedAt).getTime() <= Date.now() &&
      (receipt.assignmentId ? bindingId !== undefined && receipt.measurementBindingIds?.includes(bindingId) && receipt.assignmentProjectionSeq===projection?.projectionSeq :
        !managedBindings.some(key=>key.registryId===calibration.registryId && (bindingId ? key.measurementBindingId===bindingId :
          [...(projection?.bindings??[]),...(calibration.measurementConfigProjection?.bindings??[])].some(binding=>binding.geometryId===id&&binding.measurementBindingId===key.measurementBindingId)))) &&
      receipt.ruleReadiness.some(item => item.geometryId === id && item.ruleId === ruleId && item.status === 'ready' && item.supportedMetricKinds.includes(kind)));
    const ownedTarget = (target: { floorId: string; zoneId?: string } | undefined) => !target || !locations ||
      (locations.floors.some(floor => floor.id === target.floorId) && (!target.zoneId || locations.zones.some(zone => zone.id === target.zoneId && zone.floorId === target.floorId)));
    const issued = projections.filter(item => item.registryId === calibration.registryId && item.tenantId === calibration.tenantId && item.calibrationVersion === calibration.calibrationVersion);
    const candidate = issued.length === 1 ? issued[0].projection : calibration.measurementConfigProjection;
    const canonical = candidate ? MeasurementConfigProjectionV2Schema.safeParse(candidate) : undefined;
    const projection = issued.length <= 1 && canonical?.success && (!issued.length || issued[0].projectionSeq === canonical.data.projectionSeq) && canonical.data.siteId === calibration.siteId && canonical.data.cameraId === calibration.cameraId &&
      canonical.data.registryId === calibration.registryId && canonical.data.tenantId === calibration.tenantId && canonical.data.calibrationVersion === calibration.calibrationVersion
      ? canonical.data : undefined;
    for (const polygon of calibration.perimeterPolygons) {
      if (issued.length || candidate) {
        // A withdrawn or invalid canonical source must never revive a legacy current value.
        if (!projection || !polygon.enabled || !ownedTarget(polygon.measurementTarget)) continue;
        const bindingScope = (item: { tenantId: string; siteId: string; registryId: string; cameraId: string; calibrationVersion: number }) =>
          item.tenantId === calibration.tenantId && item.siteId === calibration.siteId && item.registryId === calibration.registryId &&
          item.cameraId === calibration.cameraId && item.calibrationVersion === calibration.calibrationVersion;
        const bindings = projection.bindings.filter(binding => bindingScope(binding) && binding.geometryId === polygon.id && binding.measurementKind === 'occupancy' && binding.intent === 'count_zone' && binding.objectClass === 'person' && binding.enabled && binding.currentAnalyticsEnabled);
        if (bindings.length !== 1) continue;
        const binding = bindings[0];
        const receipt = ready(polygon.id, binding.measurementBindingId, 'count', binding.measurementBindingId) ?? ready(polygon.id, polygon.rule?.ruleId, 'count', binding.measurementBindingId);
        if (!receipt) continue;
        const geometry = projection.geometries.find(item => bindingScope(item) && item.geometryId === polygon.id && item.geometryType === 'polygon' &&
          item.geometryRevisionId === projection.geometryRevisionIdByMeasurementBindingId[binding.measurementBindingId]);
        if (!geometry || JSON.stringify(geometry.points) !== JSON.stringify(polygon.points)) continue;
        areas.push({ cameraId: camera.id, areaId: polygon.id, label: polygon.name || polygon.id,
          calibrationVersion: calibration.calibrationVersion, calibrationId: polygon.id, objectClass: 'person', effectiveFrom: new Date(receipt.appliedAt!).toISOString(),
          measurementV2: { measurementBindingId: binding.measurementBindingId, bindingRevisionId: binding.bindingRevisionId, bindingHash: binding.bindingHash, projectionSeq: projection.projectionSeq } });
        continue;
      }
      if (!polygon.enabled || !ownedTarget(polygon.measurementTarget) || polygon.rule?.intent !== 'count_zone' || polygon.rule.objectClass !== 'person') continue;
      const receipt = ready(polygon.id, polygon.rule.ruleId, 'count');
      if (!receipt) continue;
      areas.push({ cameraId: camera.id, areaId: polygon.id, label: polygon.name || polygon.id, calibrationVersion: calibration.calibrationVersion, calibrationId: polygon.id, objectClass: 'person', effectiveFrom: new Date(receipt.appliedAt!).toISOString() });
    }
    // A classification records applicability, not proof of complete/nonduplicated exterior coverage.
    // Unreviewed legacy flags cannot create a site aggregate. Approvals are deliberately separate.
    for (const line of calibration.entranceLines) {
      if (!line.enabled || !line.measurementTarget || !ownedTarget(line.measurementTarget) || line.enterFrom === 'unknown' || !line.rule || !('objectClass' in line.rule) || line.rule.objectClass !== 'person') continue;
      const configuredLineBindings=projection?.bindings.filter(binding=>binding.geometryId===line.id&&binding.measurementKind==='line_crossing')??[];
      const historicalLineBindings=calibration.measurementConfigProjection?.bindings.filter(binding=>binding.geometryId===line.id&&binding.measurementKind==='line_crossing')??[];
      const bindings=configuredLineBindings.filter(binding=>binding.enabled);
      if((configuredLineBindings.length||historicalLineBindings.length)&&bindings.length!==1)continue;
      const receipt = bindings?.length === 1 ? ready(line.id, bindings[0].measurementBindingId, 'line_crossing', bindings[0].measurementBindingId) ?? ready(line.id, line.rule.ruleId, 'line_crossing', bindings[0].measurementBindingId) : ready(line.id, line.rule.ruleId, 'line_crossing');
      if (!receipt) continue;
      const scopes: Boundary['scope'][] = [];
      if (line.isMallEntry) scopes.push({ kind: 'site', id: calibration.siteId, label: 'Site occupancy' });
      if (line.isFloorEntry) scopes.push({ kind: 'floor', id: line.measurementTarget.floorId, label: locations?.floors.find(floor => floor.id === line.measurementTarget!.floorId)?.name ?? line.measurementTarget.floorId });
      if (line.isStallEntry && line.measurementTarget.zoneId) scopes.push({ kind: 'named_area', id: line.measurementTarget.zoneId, label: locations?.zones.find(zone => zone.id === line.measurementTarget!.zoneId)?.name ?? line.measurementTarget.zoneId });
      for (const scope of scopes) {
        const id = `${scope.kind}:${scope.id}`;
        let set = boundarySets.find(item => item.id === id);
        if (!set) { set = { id, label: scope.label, scope, configurationVersion: '', assignments: [] }; boundarySets.push(set); versions.set(id, []); }
        if (!set.assignments.some(item => item.cameraId === camera.id && item.boundaryId === line.id)) {
          set.assignments.push({ cameraId: camera.id, boundaryId: line.id });
          versions.get(id)!.push(JSON.stringify([camera.id, calibration.calibrationVersion, receipt.processorGeneration, receipt.appliedAt, line.id, line.points, line.enterFrom, line.measurementTarget, line.isMallEntry, line.isFloorEntry, line.isStallEntry]));
        }
      }
    }
  }
  for (const set of boundarySets) set.configurationVersion = createHash('sha256').update(JSON.stringify(versions.get(set.id)!.sort())).digest('hex');
  return { areas, boundarySets };
}
