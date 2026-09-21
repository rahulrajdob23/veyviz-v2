import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'crypto';
import type { Model } from 'mongoose';
import { AgentEntity } from '../models/agent.model';
import { CameraEntity } from '../models/camera.model';
import { SiteEntity } from '../models/site.model';
import { ZoneEntity } from '../models/zone.model';
import { TopologySyncOutboxService } from './topology-sync-outbox.service';
import {
  SiteBusinessTimePolicySchema,
  SiteReportingTimeInputSchema,
} from '@veyviz/contracts/dist/operator-facts';

/** Trusted gateway envelope, never read from the site request body. */
export type SitePolicyActor = {
  id: string;
  tenantId: string;
  principalType: 'user' | 'client' | 'device';
};

@Injectable()
export class SitesService {
  constructor(
    @InjectModel(SiteEntity.name)
    private readonly siteModel: Model<SiteEntity>,
    @InjectModel(AgentEntity.name)
    private readonly agentModel: Model<AgentEntity>,
    @InjectModel(CameraEntity.name)
    private readonly cameraModel: Model<CameraEntity>,
    @InjectModel(ZoneEntity.name)
    private readonly zoneModel: Model<ZoneEntity>,
    private readonly topologySyncOutbox: TopologySyncOutboxService,
  ) {}

  async list(tenantId: string) {
    const docs = (await this.siteModel
      .find({ tenantId })
      .sort({ name: 1 })
      .lean()
      .exec()) as Array<SiteEntity>;
    return {
      data: docs.map((doc) => ({
        id: doc.id,
        tenantId: doc.tenantId,
        name: doc.name,
        groupId: doc.groupId,
        ...this.reportingTimeFields(doc),
      })),
    };
  }

  async upsert(
    input: Record<string, unknown>,
    tenantId: string,
    actor?: SitePolicyActor,
    pathId?: string,
  ) {
    if (!tenantId?.trim()) throw new BadRequestException('tenantId is required');
    if (
      !input ||
      Array.isArray(input) ||
      Object.keys(input).some((key) => !['id', 'name', 'groupId', 'reportingTime'].includes(key))
    ) {
      throw new BadRequestException('Invalid site input');
    }
    if (
      typeof input.name !== 'string' ||
      !input.name.trim() ||
      (input.id !== undefined && (typeof input.id !== 'string' || !input.id.trim())) ||
      (input.groupId !== undefined && typeof input.groupId !== 'string')
    ) {
      throw new BadRequestException('Invalid site name, id or groupId');
    }
    if (
      pathId !== undefined &&
      (!pathId.trim() || (input.id !== undefined && input.id !== pathId))
    ) {
      throw new BadRequestException('Site id must match the requested site');
    }
    const id = pathId ?? ((typeof input.id === 'string' && input.id.trim()) || randomUUID());
    const reportingTime =
      input.reportingTime === undefined
        ? undefined
        : SiteReportingTimeInputSchema.safeParse(input.reportingTime);
    if (reportingTime && !reportingTime.success) {
      throw new BadRequestException('Invalid reporting time or expected policy version');
    }
    if (
      reportingTime &&
      (!actor ||
        typeof actor.id !== 'string' ||
        !actor.id.trim() ||
        actor.tenantId !== tenantId ||
        actor.principalType !== 'user')
    ) {
      throw new ForbiddenException('Reporting time requires an authenticated user in this tenant');
    }
    const payload = {
      id,
      tenantId,
      name: input.name.trim(),
      groupId: typeof input.groupId === 'string' ? input.groupId.trim() : undefined,
    };
    try {
      const doc = await this.topologySyncOutbox.withTransaction('site upsert', async (session) => {
        const filter: Record<string, unknown> = { tenantId, id };
        let policy: SiteEntity['reportingTimePolicy'];
        let upsert = pathId === undefined;
        if (reportingTime?.success) {
          if (!session)
            throw new ServiceUnavailableException('Reporting time requires an owner transaction');
          const existing = await this.siteModel
            .findOne({ tenantId, id })
            .session(session)
            .lean<SiteEntity | null>()
            .exec();
          if (pathId !== undefined && !existing) throw new NotFoundException('Site not found');
          const current = existing?.reportingTimePolicy;
          if (
            current !== undefined &&
            (!SiteBusinessTimePolicySchema.safeParse(current).success ||
              current.tenantId !== tenantId ||
              current.siteId !== id)
          ) {
            throw new ConflictException('Current reporting time policy is invalid');
          }
          const { expectedPolicyVersion, ...settings } = reportingTime.data;
          if ((current?.version ?? 0) !== expectedPolicyVersion) {
            throw new ConflictException('Reporting time policy changed; reload the site');
          }
          const unchanged =
            current &&
            current.ianaTimezone === settings.ianaTimezone &&
            current.businessDayStartsAt === settings.businessDayStartsAt &&
            current.boundaryDisambiguation === settings.boundaryDisambiguation;
          policy = unchanged
            ? undefined
            : SiteBusinessTimePolicySchema.parse({
                ...settings,
                contractVersion: 'site.business-time.v1',
                tenantId,
                siteId: id,
                version: expectedPolicyVersion + 1,
                source: 'admin_confirmed',
                effectiveFrom: new Date().toISOString(),
                confirmedBy: actor!.id.trim(),
              });
          filter['reportingTimePolicy.version'] = current ? current.version : { $exists: false };
          upsert = !existing && pathId === undefined;
        }
        const updated = await this.siteModel
          .findOneAndUpdate(
            filter,
            { $set: { ...payload, ...(policy ? { reportingTimePolicy: policy } : {}) } },
            {
              upsert,
              new: true,
              setDefaultsOnInsert: true,
              runValidators: true,
              session,
            },
          )
          .lean<SiteEntity>()
          .exec();
        if (!updated) {
          if (reportingTime)
            throw new ConflictException('Reporting time policy changed; reload the site');
          throw new NotFoundException('Site not found');
        }
        await this.topologySyncOutbox.appendSiteUpsert(session, tenantId, updated);
        return updated;
      });
      return { ...doc, ...this.reportingTimeFields(doc) };
    } catch (error) {
      if (
        reportingTime &&
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 11000
      ) {
        throw new ConflictException('Site or reporting time policy changed; reload the site');
      }
      throw error;
    }
  }

  private reportingTimeFields(doc: SiteEntity) {
    return doc.reportingTimePolicy
      ? {
          reportingTimePolicy: doc.reportingTimePolicy,
          // Existing mobile site readers consume this alias; it is derived only from confirmed policy.
          timezone: doc.reportingTimePolicy.ianaTimezone,
        }
      : {};
  }

  async delete(id: string, tenantId: string) {
    const trimmed = id.trim();
    if (!trimmed) {
      return { id: trimmed };
    }

    await this.topologySyncOutbox.withTransaction('site delete', async (session) => {
      const [site, agents] = await Promise.all([
        this.siteModel
          .findOne({ id: trimmed, tenantId })
          .session(session)
          .lean<SiteEntity | null>()
          .exec(),
        this.agentModel
          .find({ tenantId, siteId: trimmed }, { id: 1 })
          .session(session)
          .lean<Array<Pick<AgentEntity, 'id'>>>()
          .exec(),
      ]);
      const agentIds = agents.map((agent) => agent.id).filter(Boolean);
      const zoneFilter =
        agentIds.length > 0
          ? { tenantId, floorId: { $in: agentIds } }
          : { tenantId, floorId: { $in: [] } };
      const cameraFilter =
        agentIds.length > 0
          ? {
              tenantId,
              $or: [{ siteId: trimmed }, { agentId: { $in: agentIds } }],
            }
          : { tenantId, siteId: trimmed };
      const [zones, cameras] = await Promise.all([
        this.zoneModel.find(zoneFilter).session(session).lean<ZoneEntity[]>().exec(),
        this.cameraModel.find(cameraFilter).session(session).lean<CameraEntity[]>().exec(),
      ]);

      if (zones.length > 0) {
        await this.zoneModel.deleteMany(zoneFilter).session(session).exec();
      }
      if (cameras.length > 0) {
        await this.cameraModel.deleteMany(cameraFilter).session(session).exec();
      }
      if (agentIds.length > 0) {
        await this.agentModel.deleteMany({ tenantId, siteId: trimmed }).session(session).exec();
      }
      await this.siteModel.deleteOne({ id: trimmed, tenantId }).session(session).exec();

      for (const camera of cameras) {
        await this.topologySyncOutbox.appendCameraDelete(session, tenantId, camera.id);
      }
      for (const zone of zones) {
        await this.topologySyncOutbox.appendZoneDelete(session, tenantId, zone.id);
      }
      if (site) {
        await this.topologySyncOutbox.appendSiteDelete(session, tenantId, site.id);
      }
    });
    return { id: trimmed };
  }
}
