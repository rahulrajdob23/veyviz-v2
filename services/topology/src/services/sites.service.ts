import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'crypto';
import { readFileSync } from 'node:fs';
import { ClientProxy, ClientProxyFactory, Transport } from '@nestjs/microservices';
import { firstValueFrom, timeout } from 'rxjs';
import { RECORDING_SITE_ARCHIVE_COMMAND, RecordingsSiteArchiveReplySchema } from '@veyviz/contracts';
import type { ClientSession, Model } from 'mongoose';
import { AgentEntity } from '../models/agent.model';
import { CameraEntity } from '../models/camera.model';
import { SiteEntity } from '../models/site.model';
import { ZoneEntity } from '../models/zone.model';
import { TopologySyncOutboxService } from './topology-sync-outbox.service';
import {GenericCameraScopeCommandService} from './generic-camera-scope-command.service';
import {GenericCameraAuthorityClient} from './generic-camera-authority.client';
import type {CameraScopeAuthorization} from './cameras.service';
import {ruleEpisodeHash} from '@veyviz/contracts/dist/rule-episode-v1';
import { AiCameraRegistryService } from './ai-camera-registry.service';
import { RuntimeConfigRefreshService } from './runtime-config-refresh.service';
import { resolvePolicyAuditTlsOptions } from './policy-audit.service';
import {
  SiteBusinessTimePolicySchema,
  SiteReportingTimeInputSchema,
} from '@veyviz/contracts/dist/operator-facts';
import { FloorIdentityCreateBodySchema, FloorIdentityReadSchema, StoredFloorIdentitySchema } from '@veyviz/contracts/dist/floor-identity-v1';

/** Trusted gateway envelope, never read from the site request body. */
export type SitePolicyActor = {
  id: string;
  tenantId: string;
  principalType: 'user' | 'client' | 'device';
};

@Injectable()
export class SitesService implements OnModuleDestroy {
  private recordingsClient?: ClientProxy;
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
    @Optional() private readonly scopeCommands?:GenericCameraScopeCommandService,
    @Optional() private readonly scopeAuthority?:GenericCameraAuthorityClient,
  ) {}

  async onModuleDestroy() { await this.recordingsClient?.close(); }

  private publicSite(doc: SiteEntity) {
    const { floorIdentities: _floors, floorIdentityRevision: _revision, ...site } = doc;
    return site;
  }

  private floorState(site: SiteEntity) {
    const floors = site.floorIdentities ?? [];
    const revision = site.floorIdentityRevision ?? 0;
    if (!Array.isArray(floors) || floors.some(floor => !StoredFloorIdentitySchema.safeParse(floor).success))
      throw new ServiceUnavailableException('Floor identities are unavailable');
    const parsed = FloorIdentityReadSchema.safeParse({
      revision, floors: floors.map(({ id, name }) => ({ id, name })),
    });
    if (!parsed.success || revision !== floors.length || floors.some((floor, i) =>
      !floor.commandId || !floor.createdBy || floor.expectedRevision !== i || floor.createdRevision !== i + 1
    ) || new Set(floors.map(floor => floor.commandId)).size !== floors.length ||
      new Set(floors.map(floor => floor.id)).size !== floors.length ||
      new Set(floors.map(floor => floor.name)).size !== floors.length) {
      throw new ServiceUnavailableException('Floor identities are unavailable');
    }
    return parsed.data;
  }

  private async activeFloorSite(tenantId: string, siteId: string) {
    const site = await this.siteModel.findOne({ tenantId, id: siteId, status: { $ne: 'archived' } })
      .lean<(SiteEntity & { _id: unknown }) | null>().exec();
    if (!site) throw new NotFoundException('Site not found');
    if (!site._id) throw new ServiceUnavailableException('Site identity is unavailable');
    return site;
  }

  async readFloors(tenantId: string, siteId: string) {
    return { data: this.floorState(await this.activeFloorSite(tenantId, siteId)) };
  }

  async createFloor(tenantId: string, siteId: string, input: unknown, actor: SitePolicyActor) {
    const parsed = FloorIdentityCreateBodySchema.safeParse(input);
    if (!parsed.success) throw new BadRequestException('Invalid floor identity');
    if (actor.tenantId !== tenantId || actor.principalType !== 'user' || !actor.id?.trim() || actor.id !== actor.id.trim() || actor.id.length > 256)
      throw new ForbiddenException('An authenticated site administrator is required');
    const { name, commandId, expectedRevision } = parsed.data;
    const decide = (site: SiteEntity) => {
      const state = this.floorState(site);
      const existing = (site.floorIdentities ?? []).find(floor => floor.commandId === commandId);
      if (existing) {
        if (existing.name !== name || existing.createdBy !== actor.id || existing.expectedRevision !== expectedRevision)
          throw new ConflictException('Floor command conflicts with its prior receipt');
        return { data: { revision: existing.createdRevision, floor: { id: existing.id, name: existing.name } } };
      }
      if (state.revision !== expectedRevision || state.floors.some(floor => floor.name === name))
        throw new ConflictException('Floor identities changed or the name already exists');
      if (state.revision >= 256) throw new ConflictException('Site floor limit reached');
      return undefined;
    };
    const initial = await this.activeFloorSite(tenantId, siteId);
    const replay = decide(initial);
    if (replay) return replay;
    const floor = { id: randomUUID(), name, commandId, createdBy: actor.id, expectedRevision, createdRevision: expectedRevision + 1 };
    const revisionFilter = expectedRevision === 0
      ? { $or: [{ floorIdentityRevision: 0 }, { floorIdentityRevision: { $exists: false } }] }
      : { floorIdentityRevision: expectedRevision };
    const saved = await this.siteModel.findOneAndUpdate(
      { _id: initial._id, tenantId, id: siteId, status: { $ne: 'archived' }, ...revisionFilter },
      { $push: { floorIdentities: floor }, $inc: { floorIdentityRevision: 1, activityVersion: 1 } },
      { new: true, runValidators: true },
    ).lean<SiteEntity | null>().exec();
    if (!saved) {
      const after = await this.activeFloorSite(tenantId, siteId);
      const concurrentReplay = decide(after);
      if (concurrentReplay) return concurrentReplay;
      throw new ConflictException('Floor identities changed; reload the site');
    }
    return { data: { revision: floor.createdRevision, floor: { id: floor.id, name: floor.name } } };
  }

  async list(tenantId: string) {
    const docs = (await this.siteModel
      .find({ tenantId })
      .sort({ name: 1 })
      .lean()
      .exec()) as Array<SiteEntity>;
    return {
      data: docs.map((doc) => {
        // Legacy applied rows prove runtime withdrawal, but have no recording barrier receipt yet.
        const archiveRuntime = doc.archiveRuntime?.state === 'applied' && !this.recordingsStopped(doc.archiveRuntime.recordings)
          ? { ...doc.archiveRuntime, state: 'pending' as const } : doc.archiveRuntime;
        return {
          id: doc.id,
          tenantId: doc.tenantId,
          name: doc.name,
          groupId: doc.groupId,
          ...(doc.status ? { status: doc.status, archivedAt: doc.archivedAt, archivedBy: doc.archivedBy, archiveRuntime } : {}),
          ...this.reportingTimeFields(doc),
        };
      }),
    };
  }

  async getForWrite(tenantId:string,id:string){
    const rows=await this.siteModel.find({tenantId,id}).limit(2).lean<SiteEntity[]>().exec();
    if(rows.length>1)throw new ServiceUnavailableException('Site scope is ambiguous');
    const row=rows[0];return row?{exists:true,groupId:row.groupId,status:row.status}:{exists:false};
  }

  async upsert(
    input: Record<string, unknown>,
    tenantId: string,
    actor?: SitePolicyActor,
    pathId?: string,
    authority?:CameraScopeAuthorization,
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
      const doc = await this.guardSiteMutation(tenantId,id,'site.upsert',ruleEpisodeHash({tenantId,id,input,actorId:authority?.actorId}),authority,async session => {
        const scoped=await this.siteModel.findOne({tenantId,id}).session(session).lean<SiteEntity|null>().exec();
        if(!authority?.expectedSite||ruleEpisodeHash(scoped?{exists:true,groupId:scoped.groupId,status:scoped.status}:{exists:false})!==ruleEpisodeHash(authority.expectedSite))throw new ConflictException('Site scope changed; reload the site');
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
      return { ...this.publicSite(doc), ...this.reportingTimeFields(doc) };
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
    return rows[0];
  }

  async assertActiveAgent(agentId: string, tenantId: string, session?: ClientSession | null) {
    const agent = await this.agentModel.findOne({ tenantId, id: agentId }).session(session ?? null).lean<AgentEntity | null>().exec();
    if (!agent) throw new ConflictException('Agent is unavailable');
    await this.assertActive(agent.siteId, tenantId, session);
    return agent;
  }

  async assertActiveZone(zoneId: string, tenantId: string, allowMissing = false, session?: ClientSession | null) {
    const zone = await this.zoneModel.findOne({ tenantId, id: zoneId }).session(session ?? null).lean<ZoneEntity | null>().exec();
    if (!zone && allowMissing) return;
    if (!zone) throw new ConflictException('Zone is unavailable');
    await this.assertActiveAgent(zone.floorId, tenantId, session);
    return zone;
  }

  // The legacy removal command now archives. It never deletes historical topology.
  async delete(id: string, tenantId: string, actor?: SitePolicyActor,authority?:CameraScopeAuthorization) {
    const trimmed = id.trim();
    if (!trimmed) throw new BadRequestException('id is required');
    if (!actor || actor.principalType !== 'user' || actor.tenantId !== tenantId || !actor.id?.trim())
      throw new ForbiddenException('Site archive requires an authenticated user');
    const result = await this.guardSiteMutation(tenantId,trimmed,'site.archive',ruleEpisodeHash({tenantId,id:trimmed,actorId:authority?.actorId}),authority,async session => {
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
      if(!authority?.expectedSite||ruleEpisodeHash({exists:true,groupId:site.groupId,status:site.status})!==ruleEpisodeHash(authority.expectedSite))throw new ConflictException('Site scope changed; reload the site');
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
    const previous = result.site.archiveRuntime;
    let recordings = previous?.recordings;
    if (previous?.state === 'applied' && this.recordingsStopped(recordings)) return this.publicSite(result.site);
    // The committed archive remains pending if a downstream owner is unavailable. Retry re-drives it.
    let generation = previous?.generation;
    let runtimeApplied = previous?.runtimeApplied ?? (previous?.state === 'applied');
    if (!this.recordingsStopped(recordings)) {
      try { recordings = await this.archiveRecordings(tenantId, trimmed); }
      catch { /* Runtime withdrawal still proceeds when the media owner is unavailable. */ }
    }
    const targets = ['acl', 'processor', 'transcoder'] as const;
    if (!runtimeApplied && this.runtimeConfig && generation !== undefined && Number.isSafeInteger(generation) && generation >= 0) {
      // A retry must recognize completed withdrawal before requesting another generation.
      try {
        const receipt = await this.runtimeConfig.waitForAppliedGeneration([...targets], generation, 3000);
        runtimeApplied = receipt.appliedGeneration >= generation && targets.every((target) => receipt.targetStates?.[target]?.state === 'Applied') &&
          await this.runtimeConfig.confirmCameraWithdrawal(tenantId, result.cameras.map((camera) => camera.id));
      } catch { /* An unconfirmed previous request still needs the existing repair path. */ }
    }
    if (!runtimeApplied) {
      try {
        if (!this.aiRegistry || !this.runtimeConfig) throw new Error('Archive runtime authorities unavailable');
        for (const camera of result.cameras) await this.aiRegistry.upsert(camera);
        const requested = await this.runtimeConfig.requestRefresh([...targets], 'sites.archive', tenantId);
        generation = requested.generation;
        const receipt = await this.runtimeConfig.waitForAppliedGeneration([...targets], generation, 3000);
        runtimeApplied = receipt.appliedGeneration >= generation && targets.every((target) => receipt.targetStates?.[target]?.state === 'Applied') &&
          await this.runtimeConfig.confirmCameraWithdrawal(tenantId, result.cameras.map((camera) => camera.id));
      } catch { /* Durable pending status is the failure receipt; never claim stopped. */ }
    }
    const archiveRuntime = { state: runtimeApplied && this.recordingsStopped(recordings) ? 'applied' as const : 'pending' as const,
      runtimeApplied, ...(generation === undefined ? {} : { generation }), ...(recordings ? { recordings } : {}) };
    await this.siteModel.updateOne({ tenantId, id: trimmed, status: 'archived', $or: [
      { 'archiveRuntime.state': { $ne: 'applied' } },
      { 'archiveRuntime.recordings.state': { $ne: 'applied' } },
      { 'archiveRuntime.recordings.uploadsExpireAt': { $exists: false } },
      { 'archiveRuntime.recordings.uploadsExpireAt': { $gt: Date.now() } },
    ] }, { $set: { archiveRuntime } }).exec();
    const saved = await this.siteModel.findOne({ tenantId, id: trimmed, status: 'archived' }).lean<SiteEntity | null>().exec();
    if (!saved) throw new NotFoundException('Archived site not found');
    return this.publicSite(saved);
  }

  private recordingsStopped(receipt?: NonNullable<SiteEntity['archiveRuntime']>['recordings']) {
    return receipt?.state === 'applied' && Number.isSafeInteger(receipt.uploadsExpireAt) &&
      receipt.uploadsExpireAt >= 0 && receipt.uploadsExpireAt <= Date.now();
  }

  private async guardSiteMutation<T>(tenantId:string,siteId:string,operation:string,requestHash:string,
    authority:CameraScopeAuthorization|undefined,mutation:(session:ClientSession)=>Promise<T>):Promise<T>{
    if(!authority?.actorId||!this.scopeCommands||!this.scopeAuthority)throw new ServiceUnavailableException('Site authority unavailable');
    const ids=async(session:ClientSession)=>{
      const agents=await this.agentModel.find({tenantId,siteId}).select({id:1}).limit(5001).session(session).lean<AgentEntity[]>().exec();
      if(agents.length>5000)throw new ServiceUnavailableException('Site agent cohort exceeds limit');
      const agentIds=agents.map(agent=>agent.id),filter=agentIds.length?{tenantId,$or:[{siteId},{agentId:{$in:agentIds}}]}:{tenantId,siteId};
      const cameras=await this.cameraModel.find(filter).select({id:1}).limit(5001).session(session).lean<CameraEntity[]>().exec();
      if(cameras.length>5000)throw new ServiceUnavailableException('Site camera cohort exceeds limit');return cameras.map(camera=>camera.id).sort();
    };
    const commands=this.scopeCommands,remote=this.scopeAuthority;
    const block=await commands.reserve({tenantId,operation,targetId:siteId,requestHash,
      actor:{principalType:authority.principalType,principalId:authority.actorId,requiredPermission:operation==='site.archive'?'topology.sites.delete':'topology.sites.write'}},
      async session=>{const values=[];for(const id of await ids(session))values.push(await commands.canonical(session,tenantId,id));return values;});
    let result!:T;try{await commands.block(block,remote);await commands.apply(block,authority.authorize,ids,async session=>{result=await mutation(session);});}
    catch(error){try{await commands.cancel(block);}catch{/* Preserve unresolved command. */}try{await commands.deliver(tenantId,block.commandId,remote);}catch{/* Recover committed outbox. */}throw error;}
    try{await commands.deliver(tenantId,block.commandId,remote);}catch{/* Recover committed outbox. */}return result;
  }

  private async archiveRecordings(tenantId: string, siteId: string) {
    const file = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
    const internalToken = file ? readFileSync(file, 'utf8').trim() : process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!internalToken) throw new ServiceUnavailableException('Recording archive owner authentication unavailable');
    const host = process.env.RECORDINGS_SERVICE_HOST?.trim() || 'recordings-service';
    const tls = process.env.RECORDINGS_SERVICE_TLS_ENABLED ?? process.env.INTERNAL_SERVICE_TLS_ENABLED;
    this.recordingsClient ??= ClientProxyFactory.create({ transport: Transport.TCP, options: {
      host, port: Number(process.env.RECORDINGS_SERVICE_PORT || 7001),
      tlsOptions: resolvePolicyAuditTlsOptions({ ...process.env, INTERNAL_SERVICE_TLS_ENABLED: tls }, host),
    } });
    const reply = RecordingsSiteArchiveReplySchema.parse(await firstValueFrom(this.recordingsClient.send(
      { cmd: RECORDING_SITE_ARCHIVE_COMMAND }, { tenantId, siteId, internalToken },
    ).pipe(timeout(5000))));
    if (reply.tenantId !== tenantId || reply.siteId !== siteId)
      throw new ServiceUnavailableException('Recording archive owner scope mismatch');
    return { state: reply.state, uploadsExpireAt: reply.uploadsExpireAt };
  }
}
