import { CameraCalibrationCompiledSchema } from '@veyviz/shared/dist/domain/camera-calibration';
import { AiRuleCriteriaSchema } from '@veyviz/shared/dist/domain/ai-rule-criteria';
import type { AiRuleCriteriaEntity } from '../models/ai-rule-criteria.model';
import type {
  CameraCalibrationModel,
  TopologySyncCamera,
  TopologySyncCameraCalibration,
  TopologySyncSite,
  TopologySyncZone,
} from '@veyviz/shared';
import type { CameraCalibrationEntity } from '../models/camera-calibration.model';
import type { CameraEntity } from '../models/camera.model';
import type { SiteEntity } from '../models/site.model';
import type { ZoneEntity } from '../models/zone.model';

export function toTopologySyncSite(site: Pick<SiteEntity, 'id' | 'name' | 'status' | 'archivedAt' | 'archivedBy'>): TopologySyncSite {
  return {
    id: site.id,
    name: site.name,
    ...(site.status ? { status: site.status, archivedAt: site.archivedAt, archivedBy: site.archivedBy } : {}),
  };
}

export function toTopologySyncZone(
  zone: Pick<ZoneEntity, 'id' | 'floorId' | 'name' | 'bounds'>,
  siteId?: string,
): TopologySyncZone {
  const bounds = zone.bounds
    ? {
        x: zone.bounds.x,
        y: zone.bounds.y,
        width: zone.bounds.width,
        height: zone.bounds.height,
      }
    : undefined;
  return {
    id: zone.id,
    floorId: zone.floorId,
    siteId,
    name: zone.name,
    bounds,
  };
}

export function toTopologySyncCamera(
  camera: Pick<
    CameraEntity,
    | 'id'
    | 'cameraId'
    | 'agentId'
    | 'siteId'
    | 'zoneId'
    | 'name'
    | 'permitted'
    | 'labels'
    | 'lnprEnabled'
    | 'gateControlEnabled'
    | 'lprFlowRole'
    | 'enabledAiRuleIntents'
    | 'streamPolicy'
  >,
): TopologySyncCamera {
  const enabledAiRuleIntents = Array.isArray(camera.enabledAiRuleIntents)
    ? camera.enabledAiRuleIntents
    : [];
  const result: TopologySyncCamera = {
    id: camera.id,
    cameraId: camera.cameraId,
    agentId: camera.agentId,
    siteId: camera.siteId,
    zoneId: camera.zoneId,
    name: camera.name,
    permitted: camera.permitted ?? true,
    labels: Array.isArray(camera.labels) ? camera.labels : [],
    lnprEnabled: camera.lnprEnabled ?? false,
    gateControlEnabled: camera.gateControlEnabled ?? false,
    lprFlowRole: camera.lprFlowRole,
    streamPolicy: camera.streamPolicy
      ? {
          sdEnabled: camera.streamPolicy.sdEnabled,
          aiHdEnabled: camera.streamPolicy.aiHdEnabled,
          version: camera.streamPolicy.version,
          updatedAt: camera.streamPolicy.updatedAt,
        }
      : undefined,
  };
  if (enabledAiRuleIntents.length > 0) {
    result.enabledAiRuleIntents = enabledAiRuleIntents;
  }
  return result;
}

export function toTopologySyncCameraCalibration(
  calibration: CameraCalibrationEntity,
  includeMeasurementConfig = false,
): TopologySyncCameraCalibration & { measurementConfigProjection?: CameraCalibrationEntity['measurementConfigProjection'] } {
  const result: CameraCalibrationModel = {
    schemaVersion: '1',
    id: calibration.id,
    tenantId: calibration.tenantId,
    registryId: calibration.registryId,
    cameraId: calibration.cameraId,
    agentId: calibration.agentId,
    siteId: calibration.siteId,
    zoneId: calibration.zoneId,
    status: calibration.status,
    calibrationVersion: calibration.calibrationVersion,
    frame: {
      sourceFrameId: calibration.frame.sourceFrameId,
      streamVariant: calibration.frame.streamVariant,
      width: calibration.frame.width,
      height: calibration.frame.height,
      rotationDegrees: calibration.frame.rotationDegrees ?? 0,
      mirrored: calibration.frame.mirrored ?? false,
      crop: calibration.frame.crop,
      letterbox: calibration.frame.letterbox,
      capturedAt: calibration.frame.capturedAt,
      frameHash: calibration.frame.frameHash,
    },
    entranceLines: calibration.entranceLines ?? [],
    perimeterPolygons: calibration.perimeterPolygons ?? [],
    ignoreRegions: calibration.ignoreRegions ?? [],
    detectionGate: calibration.detectionGate,
    ...(calibration.drawingRuleSet ? { drawingRuleSet: calibration.drawingRuleSet } : {}),
    validationErrors: calibration.validationErrors ?? [],
    audit: {
      createdAt: toIso(calibration.createdAt) ?? new Date(0).toISOString(),
      createdBy: calibration.createdBy,
      updatedAt: toIso(calibration.updatedAt) ?? new Date(0).toISOString(),
      updatedBy: calibration.updatedBy,
      publishedAt: toIso(calibration.publishedAt),
      publishedBy: calibration.publishedBy,
      disabledAt: toIso(calibration.disabledAt),
      disabledBy: calibration.disabledBy,
      deletedAt: toIso(calibration.deletedAt),
      deletedBy: calibration.deletedBy,
      invalidatedAt: toIso(calibration.invalidatedAt),
      invalidatedBy: calibration.invalidatedBy,
      invalidatedReason: calibration.invalidatedReason,
    },
  };
  return includeMeasurementConfig && calibration.measurementConfigProjection
    ? CameraCalibrationCompiledSchema.parse({ ...result, measurementConfigProjection: calibration.measurementConfigProjection })
    : result;
}

function toIso(value?: Date | string) {
  if (!value) return undefined;
  if (value instanceof Date) return value.toISOString();
  return value;
}

export function toTopologySyncAiRuleCriteria(row: AiRuleCriteriaEntity) {
  return AiRuleCriteriaSchema.parse({
    ...row.criteria,
    tenantId: row.tenantId,
    siteId: row.siteId,
    registryId: row.registryId,
    cameraId: row.cameraId,
    calibrationVersion: row.calibrationVersion,
    geometryId: row.geometryId,
    ruleId: row.ruleId,
    criteriaRevisionId: row.criteriaRevisionId,
    criteriaHash: row.criteriaHash,
    active: row.active,
    enabled: row.enabled,
  });
}
