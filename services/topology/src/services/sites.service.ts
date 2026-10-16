import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'crypto';
import type { ClientSession, Model } from 'mongoose';
import { AgentEntity } from '../models/agent.model';
import { CameraEntity } from '../models/camera.model';
import { SiteEntity } from '../models/site.model';
import { ZoneEntity } from '../models/zone.model';
import { TopologySyncOutboxService } from './topology-sync-outbox.service';
import { AiCameraRegistryService } from './ai-camera-registry.service';
import { RuntimeConfigRefreshService } from './runtime-config-refresh.service';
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
    @Optional() private readonly aiRegistry?: AiCameraRegistryService,
    @Optional() private readonly runtimeConfig?: RuntimeConfigRefreshService,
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
        ...(doc.status ? { status: doc.status, archivedAt: doc.archivedAt, archivedBy: doc.archivedBy, archiveRuntime: doc.archiveRuntime } : {}),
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
        const filter: Record<string, unknown> = { tenantId, id, status: { $ne: 'archived' } };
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
          if (existing?.status === 'archived') throw new ConflictException('Archived sites cannot be changed');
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

  /** Writes fence on the site row so archive and a concurrent topology write cannot both commit. */
  async assertActive(siteId: string, tenantId: string, session?: ClientSession | null) {
    if (!siteId?.trim()) throw new BadRequestException('siteId is required');
    const site = session
      ? await this.siteModel.findOneAndUpdate(
          { tenantId, id: siteId, status: { $ne: 'archived' } },
          { $inc: { activityVersion: 1 } }, { new: true, session },
        ).lean<SiteEntity | null>().exec()
      : await this.siteModel.findOne({ tenantId, id: siteId }).lean<SiteEntity | null>().exec();
    if (!site) throw new ConflictException('Site is unavailable for new activity');
    if (site.status === 'archived') throw new ConflictException('Site is archived; new activity is disabled');
  }

  async assertActiveCamera(cameraId: string, tenantId: string) {
    const rows = await this.cameraModel.find({ tenantId, $or: [{ id: cameraId }, { cameraId }] }).limit(2).lean<CameraEntity[]>().exec();
    if (rows.length !== 1) throw new ConflictException('Camera is unavailable or ambiguous');
    await this.assertActive(rows[0].siteId, tenantId);
  }

  async assertActiveAgent(agentId: string, tenantId: string, session?: ClientSession | null) {
    const agent = await this.agentModel.findOne({ tenantId, id: agentId }).session(session ?? null).lean<AgentEntity | null>().exec();
    if (!agent) throw new ConflictException('Agent is unavailable');
    await this.assertActive(agent.siteId, tenantId, session);
  }

  async assertActiveZone(zoneId: string, tenantId: string, allowMissing = false, session?: ClientSession | null) {
    const zone = await this.zoneModel.findOne({ tenantId, id: zoneId }).session(session ?? null).lean<ZoneEntity | null>().exec();
    if (!zone && allowMissing) return;
    if (!zone) throw new ConflictException('Zone is unavailable');
    await this.assertActiveAgent(zone.floorId, tenantId, session);
  }

  // The legacy removal command now archives. It never deletes historical topology.
  async delete(id: string, tenantId: string, actor?: SitePolicyActor) {
    const trimmed = id.trim();
    if (!trimmed) throw new BadRequestException('id is required');
    if (!actor || actor.principalType !== 'user' || actor.tenantId !== tenantId || !actor.id?.trim())
      throw new ForbiddenException('Site archive requires an authenticated user');
    const result = await this.topologySyncOutbox.withTransaction('site archive', async (session) => {
      if (!session) throw new ServiceUnavailableException('Site archive requires owner transactions');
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
      if (!site) throw new NotFoundException('Site not found');
      const agentIds = agents.map((agent) => agent.id).filter(Boolean);
      const cameraFilter =
        agentIds.length > 0
          ? {
              tenantId,
              $or: [{ siteId: trimmed }, { agentId: { $in: agentIds } }],
            }
          : { tenantId, siteId: trimmed };
      const cameras = await this.cameraModel.find(cameraFilter).session(session).lean<CameraEntity[]>().exec();
      if (site.status === 'archived') return { site, cameras };
      const archivedAt = new Date().toISOString();
      const archived = await this.siteModel.findOneAndUpdate(
        { tenantId, id: trimmed },
        { $set: { status: 'archived', archivedAt, archivedBy: actor.id.trim(), archiveRuntime: { state: 'pending' } }, $inc: { activityVersion: 1 } },
        { new: true, session, runValidators: true },
      ).lean<SiteEntity>().exec();
      if (!archived) throw new ConflictException('Site changed while archiving');
      const disabled: CameraEntity[] = [];
      for (const camera of cameras) {
        const updated = await this.cameraModel.findOneAndUpdate(
          { tenantId, id: camera.id },
          { $set: { permitted: false, siteArchived: true, lnprEnabled: false, gateControlEnabled: false, enabledAiRuleIntents: [], streamPolicy: {
            ...camera.streamPolicy, sdEnabled: false, aiHdEnabled: false,
            version: (camera.streamPolicy?.version ?? 0) + 1, updatedAt: Date.now(), updatedBy: actor.id.trim(),
          } } }, { new: true, session, runValidators: true },
        ).lean<CameraEntity>().exec();
        if (!updated) throw new ConflictException('Camera changed while archiving');
        disabled.push(updated);
        await this.topologySyncOutbox.appendCameraUpsert(session, tenantId, updated);
      }
      await this.topologySyncOutbox.appendSiteUpsert(session, tenantId, archived);
      return { site: archived, cameras: disabled };
    });
    if (result.site.archiveRuntime?.state === 'applied') return result.site;
    // The committed archive remains pending if a downstream owner is unavailable. Retry re-drives it.
    let generation: number | undefined;
    let applied = false;
    try {
      if (!this.aiRegistry || !this.runtimeConfig) throw new Error('Archive runtime authorities unavailable');
      for (const camera of result.cameras) await this.aiRegistry.upsert(camera);
      const targets = ['acl', 'processor', 'transcoder'] as const;
      const requested = await this.runtimeConfig.requestRefresh([...targets], 'sites.archive', tenantId);
      generation = requested.generation;
      const receipt = await this.runtimeConfig.waitForAppliedGeneration([...targets], generation, 3000);
      applied = receipt.appliedGeneration >= generation && targets.every((target) => receipt.targetStates?.[target]?.state === 'Applied') &&
        await this.runtimeConfig.confirmCameraWithdrawal(tenantId, result.cameras.map((camera) => camera.id));
    } catch { /* Durable pending status is the failure receipt; never claim stopped. */ }
    const archiveRuntime = { state: applied ? 'applied' as const : 'pending' as const, ...(generation === undefined ? {} : { generation }) };
    await this.siteModel.updateOne({ tenantId, id: trimmed, status: 'archived', 'archiveRuntime.state': { $ne: 'applied' } }, { $set: { archiveRuntime } }).exec();
    return { ...result.site, archiveRuntime };
  }
}
