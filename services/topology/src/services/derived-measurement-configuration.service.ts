import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { createHash } from 'node:crypto';
import { CameraEntity } from '../models/camera.model';
import { CameraCalibrationEntity } from '../models/camera-calibration.model';
import { CameraCalibrationReadinessEntity } from '../models/camera-calibration-readiness.model';
import { AgentEntity } from '../models/agent.model';
import { ZoneEntity } from '../models/zone.model';

const MAX_SOURCES = 4096;
type Area = { cameraId: string; areaId: string; label: string; calibrationVersion: number; calibrationId: string; objectClass: 'person'; effectiveFrom: string };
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
  ) {}

  async read(tenantId: string, siteId: string) {
    const cameras = await this.cameras.find({ tenantId, siteId }).limit(MAX_SOURCES + 1).lean<CameraEntity[]>().exec();
    if (cameras.length > MAX_SOURCES) throw new ServiceUnavailableException('Counting source limit exceeded');
    if (!cameras.length) return { areas: [] as Area[], boundarySets: [] as Boundary[] };
    const ids = cameras.map(camera => camera.id);
    // One bounded batch per owner collection; no per-camera RPC and no observation-history scan.
    const receipts = await this.readiness.find({ tenantId, siteId, registryId: { $in: ids }, appliedAt: { $exists: true } })
      .sort({ appliedAt: -1, calibrationVersion: -1 }).limit(MAX_SOURCES + 1).lean<CameraCalibrationReadinessEntity[]>().exec();
    if (receipts.length > MAX_SOURCES) throw new ServiceUnavailableException('Counting receipt limit exceeded');
    const active = new Map<string, CameraCalibrationReadinessEntity>();
    for (const receipt of receipts) if (!active.has(receipt.registryId)) active.set(receipt.registryId, receipt);
    if (!active.size) return { areas: [] as Area[], boundarySets: [] as Boundary[] };
    const records = await this.calibrations.find({ tenantId, siteId, status: 'published', $or: [...active.values()].map(receipt => ({ registryId: receipt.registryId, calibrationVersion: receipt.calibrationVersion })) })
      .limit(MAX_SOURCES + 1).lean<CameraCalibrationEntity[]>().exec();
    if (records.length > MAX_SOURCES) throw new ServiceUnavailableException('Counting calibration limit exceeded');
    const floorIds = [...new Set(records.flatMap(record => [...record.entranceLines, ...record.perimeterPolygons].flatMap(geometry => geometry.measurementTarget ? [geometry.measurementTarget.floorId] : [])))];
    const floors = await this.agents.find({ tenantId, siteId, id: { $in: floorIds } }).lean<AgentEntity[]>().exec();
    const zones = await this.zones.find({ tenantId, floorId: { $in: floors.map(floor => floor.id) } }).limit(MAX_SOURCES + 1).lean<ZoneEntity[]>().exec();
    if (zones.length > MAX_SOURCES) throw new ServiceUnavailableException('Counting location limit exceeded');
    return deriveMeasurementSources(cameras, records, [...active.values()], { floors, zones });
  }
}

export function deriveMeasurementSources(cameras: CameraEntity[], records: CameraCalibrationEntity[], receipts: CameraCalibrationReadinessEntity[], locations?: { floors: AgentEntity[]; zones: ZoneEntity[] }) {
  const areas: Area[] = [];
  const boundarySets: Boundary[] = [];
  const versions = new Map<string, string[]>();
  for (const calibration of records) {
    const camera = cameras.find(item => item.id === calibration.registryId && item.tenantId === calibration.tenantId && item.siteId === calibration.siteId && item.agentId === calibration.agentId && item.cameraId === calibration.cameraId);
    const receipt = receipts.find(item => item.registryId === calibration.registryId && item.tenantId === calibration.tenantId && item.siteId === calibration.siteId && item.calibrationVersion === calibration.calibrationVersion && item.streamVariant === calibration.frame.streamVariant);
    if (!camera || camera.permitted === false || !receipt || receipt.status !== 'ready' || !receipt.appliedAt || !receipt.processorGeneration ||
        !Number.isFinite(new Date(receipt.appliedAt).getTime()) || new Date(receipt.appliedAt).getTime() > Date.now() ||
        calibration.status !== 'published' || !calibration.calibrationVersion) continue;
    const ready = (id: string, ruleId: string | undefined, kind: 'count' | 'line_crossing') => receipt.ruleReadiness.some(item => item.geometryId === id && item.ruleId === ruleId && item.status === 'ready' && item.supportedMetricKinds.includes(kind));
    const ownedTarget = (target: { floorId: string; zoneId?: string } | undefined) => !target || !locations ||
      (locations.floors.some(floor => floor.id === target.floorId) && (!target.zoneId || locations.zones.some(zone => zone.id === target.zoneId && zone.floorId === target.floorId)));
    for (const polygon of calibration.perimeterPolygons) {
      if (!polygon.enabled || !ownedTarget(polygon.measurementTarget) || polygon.rule?.intent !== 'count_zone' || polygon.rule.objectClass !== 'person' || !ready(polygon.id, polygon.rule.ruleId, 'count')) continue;
      areas.push({ cameraId: camera.id, areaId: polygon.id, label: polygon.name || polygon.id, calibrationVersion: calibration.calibrationVersion, calibrationId: polygon.id, objectClass: 'person', effectiveFrom: new Date(receipt.appliedAt).toISOString() });
    }
    // A classification records applicability, not proof of complete/nonduplicated exterior coverage.
    // Unreviewed legacy flags cannot create a site aggregate. Approvals are deliberately separate.
    for (const line of calibration.entranceLines) {
      if (!line.enabled || !line.measurementTarget || !ownedTarget(line.measurementTarget) || line.enterFrom === 'unknown' || !line.rule || !('objectClass' in line.rule) || line.rule.objectClass !== 'person' || !ready(line.id, line.rule.ruleId, 'line_crossing')) continue;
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
