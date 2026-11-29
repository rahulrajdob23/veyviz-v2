import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { AgentEntity } from '../models/agent.model';
import { CameraEntity } from '../models/camera.model';
import { SiteEntity } from '../models/site.model';
import { ZoneEntity } from '../models/zone.model';
import type { AiCameraScopeCheck } from '@veyviz/contracts';

type CameraMappingReference = {
  cameraId: string;
  agentId?: string;
  siteId?: string;
};

@Injectable()
export class TopologyReferenceValidationService {
  constructor(
    @InjectModel(AgentEntity.name)
    private readonly agentModel: Model<AgentEntity>,
    @InjectModel(CameraEntity.name)
    private readonly cameraModel: Model<CameraEntity>,
    @InjectModel(SiteEntity.name)
    private readonly siteModel: Model<SiteEntity>,
    @InjectModel(ZoneEntity.name)
    private readonly zoneModel: Model<ZoneEntity>,
  ) {}

  async resolvePermissionContext(
    tenantId: string,
    context: { siteId?: string; zoneId?: string; cameraId?: string; cameraRegistration?: { agentId: string }; zoneCreation?: { floorId: string }; siteUpsert?: true },
    principalType: 'user' | 'client' | 'device',
  ) {
    if (context.zoneCreation !== undefined) {
      if (principalType !== 'user' || !context.zoneCreation || typeof context.zoneCreation !== 'object' ||
          context.siteId !== undefined || context.zoneId !== undefined || context.cameraId !== undefined ||
          context.cameraRegistration !== undefined || context.siteUpsert !== undefined) return { data: null };
      const floorId = this.requiredString(context.zoneCreation.floorId, 'floorId');
      const floors = await this.agentModel.find({ tenantId, id: floorId }).limit(2).lean<AgentEntity[]>().exec();
      if (floors.length !== 1 || !floors[0].siteId) return { data: null };
      const sites = await this.siteModel.find({ tenantId, id: floors[0].siteId, status: { $ne: 'archived' } })
        .limit(2).lean<SiteEntity[]>().exec();
      if (sites.length !== 1) return { data: null };
      return { data: { siteId: floors[0].siteId, cameraIds: [] as string[] } };
    }
    const siteId = context.siteId === undefined ? undefined : this.requiredString(context.siteId, 'siteId');
    const zoneId = context.zoneId === undefined ? undefined : this.requiredString(context.zoneId, 'zoneId');
    const cameraId = context.cameraId === undefined ? undefined : this.requiredString(context.cameraId, 'cameraId');
    if (context.siteUpsert !== undefined &&
        (context.siteUpsert !== true || principalType !== 'user' || !siteId || zoneId || cameraId || context.cameraRegistration)) return { data: null };
    let resolvedSite = siteId;
    let resolvedZone = zoneId;
    let cameraIds: string[] = [];
    let resolvedAgent: AgentEntity | undefined;
    const registration = context.cameraRegistration;
    if (registration !== undefined) {
      if (principalType !== 'user' || !cameraId || !siteId || !registration || typeof registration !== 'object') return { data: null };
      const agentId = this.requiredString(registration.agentId, 'agentId');
      const agents = await this.agentModel.find({ tenantId, id: agentId }).limit(2).lean<AgentEntity[]>().exec();
      if (agents.length !== 1 || agents[0].siteId !== siteId) return { data: null };
      const sites = await this.siteModel.find({ tenantId, id: siteId, status: { $ne: 'archived' } })
        .limit(2).lean<SiteEntity[]>().exec();
      if (sites.length !== 1) return { data: null };
      if (zoneId) {
        const zones = await this.zoneModel.find({ tenantId, id: zoneId })
          .limit(2).lean<ZoneEntity[]>().exec();
        if (zones.length !== 1 || zones[0].floorId !== agentId) return { data: null };
      }
      resolvedAgent = agents[0];
    }
    if (cameraId) {
      const cameras = await this.cameraModel.find({ tenantId,
        ...(registration || principalType === 'client' ? { id: cameraId } : { $or: [{ id: cameraId }, { cameraId }] }),
      }, { id: 1, cameraId: 1, siteId: 1, zoneId: 1, agentId: 1 }).limit(2).lean<CameraEntity[]>().exec();
      if (cameras.length !== 1 && !(registration && cameras.length === 0)) return { data: null };
      if (cameras.length === 1) {
      const camera = cameras[0];
      // Registration authorizes the stored camera here; its owner also checks any destination change.
      if (!camera.id || !camera.siteId || !camera.agentId ||
          (!registration && ((siteId && siteId !== camera.siteId) || (zoneId && zoneId !== camera.zoneId)))) return { data: null };
      const agents = await this.agentModel.find({ tenantId, id: camera.agentId }).limit(2).lean<AgentEntity[]>().exec();
      if (agents.length !== 1 || agents[0].siteId !== camera.siteId) return { data: null };
      resolvedAgent = agents[0];
      resolvedSite = camera.siteId;
      resolvedZone = camera.zoneId;
      cameraIds = this.unique([camera.id, principalType === 'client' ? undefined : camera.cameraId]);
      }
    }
    if (resolvedZone) {
      const zones = await this.zoneModel.find({ tenantId, id: resolvedZone }).limit(2).lean<ZoneEntity[]>().exec();
      if (zones.length !== 1) return { data: null };
      if (resolvedAgent && zones[0].floorId !== resolvedAgent.id) return { data: null };
      if (!resolvedAgent) {
        const agents = await this.agentModel.find({ tenantId, id: zones[0].floorId }).limit(2).lean<AgentEntity[]>().exec();
        if (agents.length !== 1) return { data: null };
        resolvedAgent = agents[0];
      }
      if (!resolvedAgent.siteId || (resolvedSite && resolvedSite !== resolvedAgent.siteId)) return { data: null };
      resolvedSite = resolvedAgent.siteId;
    }
    if (!resolvedSite) return { data: null };
    const sites = await this.siteModel.find({ tenantId, id: resolvedSite }).limit(2).lean<SiteEntity[]>().exec();
    if (sites.length === 0 && context.siteUpsert === true)
      return { data: { siteId: resolvedSite, zoneId: resolvedZone, cameraIds, siteUpsert: true as const } };
    if (sites.length !== 1) return { data: null };
    return { data: { siteId: resolvedSite, zoneId: resolvedZone, cameraIds } };
  }

  async validateAiCameraScope(tenantId: string, scope: AiCameraScopeCheck) {
    const cameras = await this.cameraModel
      .find(
        {
          tenantId,
          agentId: scope.connectorAgentId,
          $or: [{ id: scope.cameraRef }, { cameraId: scope.cameraRef }],
        },
        { id: 1, siteId: 1, zoneId: 1 },
      )
      .limit(2)
      .lean()
      .exec();
    if (cameras.length !== 1) return { valid: false };
    const camera = cameras[0];
    const activeSites = await this.siteModel.find({ tenantId, id: camera.siteId, status: { $ne: 'archived' } }, { id: 1 }).limit(2).lean().exec();
    if (activeSites.length !== 1) return { valid: false };
    if (scope.scopeKind === 'site') {
      if (camera.siteId !== scope.scopeRef) return { valid: false };
      const sites = await this.siteModel
        .find({ tenantId, id: scope.scopeRef }, { id: 1 })
        .limit(2)
        .lean()
        .exec();
      return { valid: sites.length === 1 };
    }
    if (camera.zoneId !== scope.scopeRef) return { valid: false };
    const zones = await this.zoneModel
      .find({ tenantId, id: scope.scopeRef }, { id: 1 })
      .limit(2)
      .lean()
      .exec();
    return { valid: zones.length === 1 };
  }

  async validateIdentityMappings(
    tenantId: string,
    agentIds: string[],
    cameraMappings: CameraMappingReference[],
    resolveCanonicalCameraIds = false,
  ) {
    const normalizedAgentIds = this.unique(agentIds);
    const mappedAgentIds = this.unique(cameraMappings.map((mapping) => mapping.agentId));
    const siteIds = this.unique(cameraMappings.map((mapping) => mapping.siteId));
    await Promise.all([
      this.assertKnownAgentIds(tenantId, [...normalizedAgentIds, ...mappedAgentIds]),
      this.assertKnownSiteIds(tenantId, siteIds),
    ]);

    const canonicalCameraIds: string[] = [];
    for (const mapping of cameraMappings) {
      const cameraId = mapping.cameraId.trim();
      const filter: Record<string, unknown> = {
        tenantId,
        ...(resolveCanonicalCameraIds ? { cameraId } : { $or: [{ id: cameraId }, { cameraId }] }),
      };
      if (mapping.agentId?.trim()) filter.agentId = mapping.agentId.trim();
      if (mapping.siteId?.trim()) filter.siteId = mapping.siteId.trim();
      if (resolveCanonicalCameraIds) {
        if (normalizedAgentIds.length !== 1 || filter.agentId !== normalizedAgentIds[0])
          throw new BadRequestException('Canonical AI routes require one exact camera agent');
        filter.permitted = { $ne: false };
        filter.siteArchived = { $ne: true };
      }
      const matches = await this.cameraModel.find(filter, { id: 1 }).limit(2).lean().exec();
      if (!matches.length) {
        throw new BadRequestException(`cameraId ${cameraId} is not registered for this tenant`);
      }
      if (resolveCanonicalCameraIds) {
        if (matches.length !== 1 || !matches[0].id) throw new BadRequestException('Canonical AI camera is ambiguous');
        canonicalCameraIds.push(matches[0].id);
      } else if (!mapping.agentId?.trim() && matches.length > 1) {
        throw new BadRequestException(`cameraId ${cameraId} is ambiguous; provide agentId`);
      }
    }
    return { valid: true, ...(resolveCanonicalCameraIds ? { canonicalCameraIds } : {}) };
  }

  async resolveMeasurementWorkCamera(tenantId: string, registryId: string) {
    const rows = await this.cameraModel.find({ tenantId, id: registryId }).limit(2).lean<CameraEntity[]>().exec();
    const camera = rows[0];
    if (rows.length !== 1 || !camera.cameraId || !camera.agentId || !camera.siteId || camera.siteArchived || camera.permitted === false)
      throw new BadRequestException('Measurement camera is unavailable or ambiguous');
    const [agents, sites, references] = await Promise.all([
      this.agentModel.find({ tenantId, id: camera.agentId, siteId: camera.siteId }).limit(2).lean().exec(),
      this.siteModel.find({ tenantId, id: camera.siteId, status: { $ne: 'archived' } }).limit(2).lean().exec(),
      this.cameraModel.find({ tenantId, agentId: camera.agentId, cameraId: camera.cameraId }).limit(2).lean().exec(),
    ]);
    if (agents.length !== 1 || sites.length !== 1 || references.length !== 1 || references[0].id !== camera.id)
      throw new BadRequestException('Measurement camera parents are unavailable or ambiguous');
    return camera;
  }

  async resolveCamera(payload: Record<string, unknown>) {
    const tenantId = this.requiredString(payload.tenantId, 'tenantId');
    const cameraId = this.requiredString(payload.cameraId, 'cameraId');
    const agentId = this.requiredString(payload.agentId, 'agentId');
    const matches = await this.cameraModel
      .find({
        tenantId,
        $or: [
          { id: cameraId },
          { id: `${agentId}-${cameraId}` },
          { cameraId },
          { agentId, cameraId },
        ],
      })
      .limit(2)
      .lean<CameraEntity[]>()
      .exec();
    const camera = matches[0];
    if (!camera) throw new BadRequestException('camera not found');
    if (camera.siteArchived || camera.permitted === false) throw new BadRequestException('Camera is unavailable for new activity');
    return { ok: true, camera, effectiveTenantId: tenantId, targetCameraId: camera.id };
  }

  private async assertKnownAgentIds(tenantId: string, agentIds: string[]) {
    const normalized = this.unique(agentIds);
    if (!normalized.length) return;
    const rows = await this.agentModel
      .find({ tenantId, id: { $in: normalized } }, { id: 1 })
      .lean<Array<{ id?: string }>>()
      .exec();
    const known = new Set(rows.map((row) => row.id?.trim()).filter(Boolean));
    const missing = normalized.filter((agentId) => !known.has(agentId));
    if (missing.length) {
      throw new BadRequestException(`Unknown agentIds for tenant: ${missing.join(', ')}`);
    }
  }

  private async assertKnownSiteIds(tenantId: string, siteIds: string[]) {
    const normalized = this.unique(siteIds);
    if (!normalized.length) return;
    const rows = await this.siteModel
      .find({ tenantId, id: { $in: normalized } }, { id: 1 })
      .lean<Array<{ id?: string }>>()
      .exec();
    const known = new Set(rows.map((row) => row.id?.trim()).filter(Boolean));
    const missing = normalized.filter((siteId) => !known.has(siteId));
    if (missing.length) {
      throw new BadRequestException(`Unknown siteIds for tenant: ${missing.join(', ')}`);
    }
  }

  private requiredString(value: unknown, field: string) {
    const normalized = typeof value === 'string' ? value.trim() : '';
    if (!normalized) throw new BadRequestException(`${field} is required`);
    return normalized;
  }

  private unique(values: Array<string | undefined>) {
    return Array.from(
      new Set(
        values.map((value) => value?.trim()).filter((value): value is string => Boolean(value)),
      ),
    );
  }
}
