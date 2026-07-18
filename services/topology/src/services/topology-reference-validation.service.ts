import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { AgentEntity } from '../models/agent.model';
import { CameraEntity } from '../models/camera.model';
import { SiteEntity } from '../models/site.model';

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
  ) {}

  async validateIdentityMappings(
    tenantId: string,
    agentIds: string[],
    cameraMappings: CameraMappingReference[],
  ) {
    const normalizedAgentIds = this.unique(agentIds);
    const mappedAgentIds = this.unique(cameraMappings.map((mapping) => mapping.agentId));
    const siteIds = this.unique(cameraMappings.map((mapping) => mapping.siteId));
    await Promise.all([
      this.assertKnownAgentIds(tenantId, [...normalizedAgentIds, ...mappedAgentIds]),
      this.assertKnownSiteIds(tenantId, siteIds),
    ]);

    for (const mapping of cameraMappings) {
      const cameraId = mapping.cameraId.trim();
      const filter: Record<string, unknown> = {
        tenantId,
        $or: [{ id: cameraId }, { cameraId }],
      };
      if (mapping.agentId?.trim()) filter.agentId = mapping.agentId.trim();
      if (mapping.siteId?.trim()) filter.siteId = mapping.siteId.trim();
      const matches = await this.cameraModel
        .find(filter, { id: 1 })
        .limit(2)
        .lean()
        .exec();
      if (!matches.length) {
        throw new BadRequestException(`cameraId ${cameraId} is not registered for this tenant`);
      }
      if (!mapping.agentId?.trim() && matches.length > 1) {
        throw new BadRequestException(`cameraId ${cameraId} is ambiguous; provide agentId`);
      }
    }
    return { valid: true };
  }

  async resolveCamera(payload: Record<string, unknown>) {
    const tenantId = this.requiredString(payload.tenantId, 'tenantId');
    const cameraId = this.requiredString(payload.cameraId, 'cameraId');
    const agentId = this.requiredString(payload.agentId, 'agentId');
    const matches = await this.cameraModel
      .find({
        tenantId,
        $or: [{ id: cameraId }, { id: `${agentId}-${cameraId}` }, { cameraId }, { agentId, cameraId }],
      })
      .limit(2)
      .lean<CameraEntity[]>()
      .exec();
    const camera = matches[0];
    if (!camera) throw new BadRequestException('camera not found');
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
    return Array.from(new Set(values.map((value) => value?.trim()).filter((value): value is string => Boolean(value))));
  }
}
