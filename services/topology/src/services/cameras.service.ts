import { BadRequestException, ConflictException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Model } from 'mongoose';
import { CameraEntity } from '../models/camera.model';
import { AiCameraRegistryService } from './ai-camera-registry.service';
import { PolicyAuditService } from './policy-audit.service';
import { RuntimeConfigRefreshService } from './runtime-config-refresh.service';
import { TopologySyncOutboxService } from './topology-sync-outbox.service';
import { GenericCameraScopeCommandService } from './generic-camera-scope-command.service';
import { GenericCameraAuthorityClient } from './generic-camera-authority.client';
import { ruleEpisodeHash } from '@veyviz/contracts/dist/rule-episode-v1';
import { SitesService } from './sites.service';
import { AgentEntity } from '../models/agent.model';
import { ZoneEntity } from '../models/zone.model';
import { SiteEntity } from '../models/site.model';
import type { CameraRegistryItem } from '@veyviz/shared';

type CameraCapabilityChange = {
  field: 'lnpr' | 'gate_control';
  previousEnabled?: boolean;
  nextEnabled: boolean;
};

type CameraFlowRole = 'entry' | 'exit' | 'bidirectional';

type CameraAiRuleIntent =
  | 'entry_line'
  | 'exit_line'
  | 'passage_line'
  | 'count_zone'
  | 'queue_zone'
  | 'dwell_zone'
  | 'restricted_zone'
  | 'lpr_gate';

type CameraFlowRoleChange = {
  previousFlowRole?: CameraFlowRole;
  nextFlowRole: CameraFlowRole;
};

type CameraAiRuleIntentChange = {
  previousIntents: CameraAiRuleIntent[];
  nextIntents: CameraAiRuleIntent[];
};

export type CameraScopeAuthorization = {principalType:'user'|'client'|'device';actorId:string;authorize:()=>Promise<boolean>;expectedCamera?:{id:string;siteId:string;agentId:string;cameraId:string;zoneId?:string};expectedAgentSite?:string|null;expectedZoneFloor?:string;expectedSite?:{exists:boolean;groupId?:string;status?:string}};

type CameraAuditMetadata = {
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
  writeSource?: string;
};

export type CameraWriteScope = {
  id: string;
  destination: { siteId: string; agentId: string; zoneId?: string; parents: string };
  current?: { siteId: string; agentId: string; cameraId: string; zoneId?: string; documentId?: string; snapshot: string };
};

const AI_RULE_INTENTS: CameraAiRuleIntent[] = [
  'entry_line',
  'exit_line',
  'passage_line',
  'count_zone',
  'queue_zone',
  'dwell_zone',
  'restricted_zone',
  'lpr_gate',
];

const AI_RULE_INTENT_SET = new Set<string>(AI_RULE_INTENTS);

@Injectable()
export class CamerasService {
  private readonly logger = new Logger(CamerasService.name);
  constructor(
    @InjectModel(CameraEntity.name)
    private readonly cameraModel: Model<CameraEntity>,
    private readonly aiRegistry: AiCameraRegistryService,
    private readonly runtimeConfigRefresh: RuntimeConfigRefreshService,
    private readonly policyAudit: PolicyAuditService,
    private readonly topologySyncOutbox: TopologySyncOutboxService,
    private readonly sites: SitesService = undefined!,
    @InjectModel(AgentEntity.name) private readonly agentModel: Model<AgentEntity> = undefined!,
    @InjectModel(ZoneEntity.name) private readonly zoneModel: Model<ZoneEntity> = undefined!,
    @InjectModel(SiteEntity.name) private readonly siteModel: Model<SiteEntity> = undefined!,
    private readonly scopeCommands:GenericCameraScopeCommandService = undefined!,
    private readonly scopeAuthority:GenericCameraAuthorityClient = undefined!,
  ) {}

  async resolveWriteScope(input: Record<string, unknown>, tenantId: string, session?: ClientSession | null): Promise<CameraWriteScope> {
    const id = typeof input.id === 'string' && input.id.trim() ? input.id.trim()
      : `${String(input.agentId ?? '').trim()}-${String(input.cameraId ?? '').trim()}`.replace(/\s+/g, '');
    const agentId = String(input.agentId ?? '').trim();
    const siteId = String(input.siteId ?? '').trim();
    if (!id || !agentId || !siteId || !String(input.cameraId ?? '').trim())
      throw new BadRequestException('Camera identity and parents are required');
    if (input.zoneId !== undefined && input.zoneId !== null && (typeof input.zoneId !== 'string' || !input.zoneId.trim()))
      throw new BadRequestException('Invalid camera zone');
    const rows = await this.cameraModel.find({ tenantId, id }).limit(2).session(session ?? null).lean<Array<CameraEntity & { _id?: unknown }>>().exec();
    if (rows.length > 1) throw new ConflictException('Camera identity is ambiguous');
    const existing = rows[0];
    const zoneId = input.zoneId === null ? undefined : typeof input.zoneId === 'string' ? input.zoneId.trim() : existing?.zoneId;
    const floors = await this.agentModel.find({ tenantId, id: agentId }).limit(2).session(session ?? null).lean<Array<AgentEntity & { _id?: unknown }>>().exec();
    if (floors.length !== 1 || floors[0].siteId !== siteId) throw new ConflictException('Camera floor and site do not match');
    const sites = await this.siteModel.find({ tenantId, id: siteId, status: { $ne: 'archived' } }).limit(2).session(session ?? null).lean<Array<SiteEntity & { _id?: unknown }>>().exec();
    if (sites.length !== 1) throw new ConflictException('Camera site is unavailable or ambiguous');
    let zone: (ZoneEntity & { _id?: unknown }) | undefined;
    if (zoneId) {
      const zones = await this.zoneModel.find({ tenantId, id: zoneId }).limit(2).session(session ?? null).lean<Array<ZoneEntity & { _id?: unknown }>>().exec();
      if (zones.length !== 1 || zones[0].floorId !== agentId) throw new ConflictException('Camera zone and floor do not match');
      zone = zones[0];
    }
    return { id, destination: { siteId, agentId, ...(zoneId ? { zoneId } : {}),
      parents: JSON.stringify([String(sites[0]._id ?? ''), String(floors[0]._id ?? ''), zone ? String(zone._id ?? '') : null]) },
      ...(existing ? { current: { siteId: existing.siteId, agentId: existing.agentId, cameraId: existing.cameraId,
        ...(existing.zoneId ? { zoneId: existing.zoneId } : {}), ...(existing._id ? { documentId: String(existing._id) } : {}),
        snapshot: JSON.stringify(existing) } } : {}) };
  }

  async list(query: Record<string, unknown>, tenantId: string) {
    const page = Math.max(1, Number(query.page ?? 1));
    const limit = Math.min(200, Math.max(1, Number(query.limit ?? 50)));
    const filter: Record<string, unknown> = { tenantId };
    if (typeof query.siteId === 'string') filter.siteId = query.siteId;
    if (typeof query.agentId === 'string') filter.agentId = query.agentId;
    if (typeof query.cameraId === 'string') filter.cameraId = query.cameraId;
    if (typeof query.cameraRef === 'string' && query.cameraRef.trim()) {
      const cameraRef = query.cameraRef.trim();
      filter.$or = [{ id: cameraRef }, { cameraId: cameraRef }];
    }
    if (typeof query.zoneId === 'string') filter.zoneId = query.zoneId;
    if (typeof query.q === 'string' && query.q) filter.$text = { $search: String(query.q) };

    const skip = (page - 1) * limit;
    const data = await this.cameraModel
      .find(filter)
      .sort({ name: 1, id: 1, _id: 1 })
      .skip(skip)
      .limit(limit)
      .lean<CameraEntity[]>()
      .exec();
    return { data, meta: { page, limit } };
  }

  async registry(tenantId: string) {
    const docs = await this.cameraModel
      .find({ tenantId })
      .sort({ name: 1 })
      .lean<CameraEntity[]>()
      .exec();

    return {
      tenantId,
      items: docs.map((camera) => this.toRegistry(camera)),
    };
  }

  async registryPage(tenantId: string, siteId: string, after: string, limit: number) {
    const filter: Record<string, unknown> = { tenantId };
    if (siteId) filter.siteId = siteId;
    if (after) filter.id = { $gt: after };
    const docs = await this.cameraModel.find(filter).sort({ id: 1 }).limit(limit + 1)
      .lean<CameraEntity[]>().exec();
    return { items: docs.slice(0, limit).map((camera) => this.toRegistry(camera)), hasMore: docs.length > limit };
  }

  async upsert(
    input: Record<string, unknown>,
    tenantId: string,
    actorId = 'system',
    audit: CameraAuditMetadata = {},
    actorDisplayName?: string,
    authorizedScope?: CameraWriteScope,
    cameraAuthority?:CameraScopeAuthorization,
  ) {
    const id =
      typeof input.id === 'string' && input.id.trim()
        ? input.id.trim()
        : `${String(input.agentId ?? '').trim()}-${String(input.cameraId ?? '').trim()}`.replace(
            /\s+/g,
            '',
          );
    const existing = await this.cameraModel.findOne({ tenantId, id }).lean<CameraEntity>().exec();
    const labels = Array.isArray(input.labels)
      ? input.labels.map((label) => String(label).trim()).filter(Boolean)
      : (existing?.labels ?? []);
    const hasLnprEnabled = typeof input.lnprEnabled === 'boolean';
    const hasGateControlEnabled = typeof input.gateControlEnabled === 'boolean';
    const nextLnprEnabled = hasLnprEnabled
      ? Boolean(input.lnprEnabled)
      : (existing?.lnprEnabled ?? false);
    const nextGateControlEnabled = hasGateControlEnabled
      ? Boolean(input.gateControlEnabled)
      : (existing?.gateControlEnabled ?? false);
    const hasLprFlowRole =
      typeof input.lprFlowRole === 'string' &&
      ['entry', 'exit', 'bidirectional'].includes(input.lprFlowRole.trim());
    const nextLprFlowRole = hasLprFlowRole
      ? (String(input.lprFlowRole).trim() as CameraFlowRole)
      : ((existing?.lprFlowRole as CameraFlowRole | undefined) ?? 'bidirectional');
    const hasEnabledAiRuleIntents = Object.prototype.hasOwnProperty.call(
      input,
      'enabledAiRuleIntents',
    );
    const previousEnabledAiRuleIntents = this.normalizeAiRuleIntents(
      existing?.enabledAiRuleIntents,
    );
    const nextEnabledAiRuleIntents = hasEnabledAiRuleIntents
      ? this.normalizeAiRuleIntents(input.enabledAiRuleIntents)
      : previousEnabledAiRuleIntents;
    const now = Date.now();
    const capabilityActorLabel = actorDisplayName?.trim() || actorId;

    const payload: Partial<CameraEntity> & { id: string } = {
      id,
      tenantId,
      agentId: String(input.agentId ?? '').trim(),
      cameraId: String(input.cameraId ?? '').trim(),
      siteId: String(input.siteId ?? '').trim(),
      name: String(input.name ?? '').trim(),
      labels,
      permitted: typeof input.permitted === 'boolean' ? input.permitted : (existing?.permitted ?? true),
      floorLabel: typeof input.floorLabel === 'string' ? input.floorLabel.trim() : undefined,
      zoneLabel: typeof input.zoneLabel === 'string' ? input.zoneLabel.trim() : undefined,
      rtspUrl: String(input.rtspUrl ?? '').trim(),
      lnprEnabled: nextLnprEnabled,
      gateControlEnabled: nextGateControlEnabled,
      lprFlowRole: nextLprFlowRole,
      enabledAiRuleIntents: nextEnabledAiRuleIntents,
    };
    if (typeof input.zoneId === 'string') {
      payload.zoneId = input.zoneId.trim();
    }

    if (hasLnprEnabled) {
      payload.lnprConfig =
        existing?.lnprEnabled === nextLnprEnabled && existing?.lnprConfig
          ? existing.lnprConfig
          : {
              enabled: nextLnprEnabled,
              updatedAt: now,
              updatedBy: capabilityActorLabel,
              updatedBySubject: actorId,
            };
    } else if (existing?.lnprConfig) {
      payload.lnprConfig = existing.lnprConfig;
    }

    if (hasGateControlEnabled) {
      payload.gateControlConfig =
        existing?.gateControlEnabled === nextGateControlEnabled && existing?.gateControlConfig
          ? existing.gateControlConfig
          : {
              enabled: nextGateControlEnabled,
              updatedAt: now,
              updatedBy: capabilityActorLabel,
              updatedBySubject: actorId,
            };
    } else if (existing?.gateControlConfig) {
      payload.gateControlConfig = existing.gateControlConfig;
    }

    if (hasLprFlowRole) {
      payload.lprFlowRoleConfig =
        existing?.lprFlowRole === nextLprFlowRole && existing?.lprFlowRoleConfig
          ? existing.lprFlowRoleConfig
          : {
              flowRole: nextLprFlowRole,
              updatedAt: now,
              updatedBy: capabilityActorLabel,
              updatedBySubject: actorId,
            };
    } else if (existing?.lprFlowRoleConfig) {
      payload.lprFlowRoleConfig = existing.lprFlowRoleConfig;
    }

    if (hasEnabledAiRuleIntents) {
      payload.aiRuleIntentsConfig =
        this.sameStringArray(previousEnabledAiRuleIntents, nextEnabledAiRuleIntents) &&
        existing?.aiRuleIntentsConfig
          ? existing.aiRuleIntentsConfig
          : {
              intents: nextEnabledAiRuleIntents,
              updatedAt: now,
              updatedBy: capabilityActorLabel,
              updatedBySubject: actorId,
            };
    } else if (existing?.aiRuleIntentsConfig) {
      payload.aiRuleIntentsConfig = existing.aiRuleIntentsConfig;
    }

    let doc: CameraEntity | null;
    try {
    doc = await this.guardCameraMutation(tenantId,id,'camera.upsert',ruleEpisodeHash({tenantId,id,input,actorId:cameraAuthority?.actorId}),cameraAuthority,async (session) => {
      if (authorizedScope) {
        if (!session) throw new ServiceUnavailableException('Camera authorization requires an owner transaction');
        const currentScope = await this.resolveWriteScope(input, tenantId, session);
        if (JSON.stringify(currentScope) !== JSON.stringify(authorizedScope))
          throw new ConflictException('Camera identity or parents changed; reload the camera');
      }
      if (existing?.siteId) await this.sites.assertActive(existing.siteId, tenantId, session);
      await this.sites.assertActive(String(payload.siteId ?? ''), tenantId, session);
      const updated = await this.cameraModel
        .findOneAndUpdate({ tenantId, id, ...(authorizedScope?.current ? {
          ...(authorizedScope.current.documentId ? { _id: authorizedScope.current.documentId } : {}),
          siteId: authorizedScope.current.siteId, agentId: authorizedScope.current.agentId,
          cameraId: authorizedScope.current.cameraId, zoneId: authorizedScope.current.zoneId ?? { $exists: false },
        } : {}) }, {
          $set: payload,
          ...(input.zoneId === null ? { $unset: { zoneId: '' } } : {}),
        }, {
          upsert: !authorizedScope?.current,
          new: true,
          setDefaultsOnInsert: true,
          session,
        })
        .lean<CameraEntity>()
        .exec();
      if (updated) {
        await this.topologySyncOutbox.appendCameraUpsert(session, tenantId, updated);
      }
      return updated;
    });
    } catch (error) {
      if (authorizedScope && error && typeof error === 'object' && 'code' in error && (error.code === 11000 || error.code === 112))
        throw new ConflictException('Camera identity or parents changed; reload the camera');
      throw error;
    }
    if (authorizedScope && !doc) throw new ConflictException('Camera identity or parents changed; reload the camera');

    if (doc) {
      await this.recordCapabilityAudit(doc, tenantId, actorId, audit, [
        this.buildCapabilityChange('lnpr', existing?.lnprEnabled, nextLnprEnabled, hasLnprEnabled),
        this.buildCapabilityChange(
          'gate_control',
          existing?.gateControlEnabled,
          nextGateControlEnabled,
          hasGateControlEnabled,
        ),
      ]);
      await this.recordFlowRoleAudit(
        doc,
        tenantId,
        actorId,
        audit,
        this.buildFlowRoleChange(
          existing?.lprFlowRole as CameraFlowRole | undefined,
          nextLprFlowRole,
          hasLprFlowRole,
        ),
      );
      await this.recordAiRuleIntentAudit(
        doc,
        tenantId,
        actorId,
        audit,
        this.buildAiRuleIntentChange(
          previousEnabledAiRuleIntents,
          nextEnabledAiRuleIntents,
          hasEnabledAiRuleIntents,
        ),
      );
    }

    try {
      await this.aiRegistry.upsert(doc as CameraEntity);
    } catch (error) {
      // Unconditional: the `instanceof Error` guard this replaces meant a
      // rejection that was not an `Error` — a thrown string, a plain object, an
      // ioredis reply object — logged nothing whatsoever, so the camera was
      // saved, the operator was told it worked, and the AI pipeline never heard
      // about it with no trace anywhere. The save itself stays successful on
      // purpose: topology owns the camera and the registry is a projection of it.
      this.logger.warn(
        `Camera ${id} was saved but did not reach the AI registry, so the AI ` +
          `pipeline will not see it until it is saved again: ${
            error instanceof Error ? error.message : String(error)
          }`,
      );
    }

    await this.runtimeConfigRefresh.requestRefresh(
      ['processor', 'transcoder'],
      'cameras.upsert',
      tenantId,
    );

    return doc;
  }

  async delete(id: string, tenantId: string, cameraAuthority?:CameraScopeAuthorization) {
    const camera = await this.cameraModel
      .findOne({
        tenantId,
        $or: [{ id }, { cameraId: id }],
      })
      .lean<CameraEntity>()
      .exec();

    if (!camera) {
      return {
        id,
        deleted: false,
      };
    }

    const expected=cameraAuthority?.expectedCamera;
    if(!expected||expected.id!==camera.id||expected.siteId!==camera.siteId||expected.agentId!==camera.agentId||expected.cameraId!==camera.cameraId||expected.zoneId!==camera.zoneId)throw new ConflictException('Camera scope changed; reload the camera');
    const result = await this.guardCameraMutation(tenantId,camera.id,'camera.delete',ruleEpisodeHash({tenantId,id:camera.id,actorId:cameraAuthority?.actorId}),cameraAuthority,
      async (session) => {
        await this.sites.assertActive(camera.siteId, tenantId, session);
        const deleted = await this.cameraModel
          .deleteOne({
            tenantId,
            id:expected.id,siteId:expected.siteId,agentId:expected.agentId,cameraId:expected.cameraId,zoneId:expected.zoneId??{$exists:false},
          })
          .session(session)
          .exec();
        if ((deleted.deletedCount ?? 0) > 0) {
          await this.topologySyncOutbox.appendCameraDelete(session, tenantId, camera.id);
        }
        return deleted;
      },
    );
    try {
      await this.aiRegistry.remove(camera);
    } catch (error) {
      // Same unconditional log as the upsert path above, and the same reason: a
      // non-`Error` rejection used to leave a deleted camera still listed in the
      // AI registry with nothing written down anywhere.
      this.logger.warn(
        `Camera ${camera.id} was deleted but is still listed in the AI ` +
          `registry: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    await this.runtimeConfigRefresh.requestRefresh(
      ['processor', 'transcoder'],
      'cameras.delete',
      tenantId,
    );
    return {
      id,
      deleted: (result.deletedCount ?? 0) > 0,
    };
  }

  /** All scope writes reserve and block before their existing Topology transaction. */
  private async guardCameraMutation<T>(tenantId:string,registryId:string,operation:string,requestHash:string,
    authority:CameraScopeAuthorization|undefined,mutation:(session:ClientSession)=>Promise<T>):Promise<T>{
    if(!authority?.actorId||!this.scopeCommands||!this.scopeAuthority)throw new ServiceUnavailableException('Camera authority is unavailable');
    const block=await this.scopeCommands.reserve({tenantId,operation,targetId:registryId,requestHash,
      actor:{principalType:authority.principalType,principalId:authority.actorId,requiredPermission:operation==='camera.delete'?'camera.registry.delete':'camera.registry.write'}},
      async session=>[await this.scopeCommands.canonical(session,tenantId,registryId)]);
    let result!:T;
    try{
      await this.scopeCommands.block(block,this.scopeAuthority);
      await this.scopeCommands.apply(block,authority.authorize,async()=>[registryId],async session=>{result=await mutation(session);});
    }catch(error){
      try{await this.scopeCommands.cancel(block);}catch{/* A committed apply or a changed scope remains a durable recovery obligation. */}
      try{await this.scopeCommands.deliver(tenantId,block.commandId,this.scopeAuthority);}catch{/* Retain the confirmation outbox for recovery. */}
      throw error;
    }
    try{await this.scopeCommands.deliver(tenantId,block.commandId,this.scopeAuthority);}catch{/* Retain the confirmation outbox for recovery. */}
    return result;
  }

  private toRegistry(camera: CameraEntity): CameraRegistryItem {
    return {
      tenantId: camera.tenantId,
      id: camera.id,
      name: camera.name,
      agentId: camera.agentId,
      cameraId: camera.cameraId,
      zoneId: camera.zoneId,
      site: camera.siteId,
      streamStatus: 'down',
      permitted: camera.permitted ?? true,
      floorLabel: camera.floorLabel,
      zoneLabel: camera.zoneLabel,
      rtspUrl: camera.rtspUrl,
      lnprEnabled: camera.lnprEnabled ?? false,
      gateControlEnabled: camera.gateControlEnabled ?? false,
      lprFlowRole: (camera.lprFlowRole as CameraFlowRole | undefined) ?? 'bidirectional',
      enabledAiRuleIntents: this.normalizeAiRuleIntents(camera.enabledAiRuleIntents),
      lnprConfig: camera.lnprConfig
        ? {
            enabled: camera.lnprConfig.enabled,
            updatedAt: camera.lnprConfig.updatedAt,
            updatedBy: camera.lnprConfig.updatedBy,
            updatedBySubject: camera.lnprConfig.updatedBySubject,
          }
        : undefined,
      gateControlConfig: camera.gateControlConfig
        ? {
            enabled: camera.gateControlConfig.enabled,
            updatedAt: camera.gateControlConfig.updatedAt,
            updatedBy: camera.gateControlConfig.updatedBy,
            updatedBySubject: camera.gateControlConfig.updatedBySubject,
          }
        : undefined,
      lprFlowRoleConfig: camera.lprFlowRoleConfig
        ? {
            flowRole: camera.lprFlowRoleConfig.flowRole,
            updatedAt: camera.lprFlowRoleConfig.updatedAt,
            updatedBy: camera.lprFlowRoleConfig.updatedBy,
            updatedBySubject: camera.lprFlowRoleConfig.updatedBySubject,
          }
        : undefined,
      streamPolicy: camera.streamPolicy
        ? {
            sdEnabled: camera.streamPolicy.sdEnabled,
            sdMode: camera.streamPolicy.sdMode,
            aiHdEnabled: camera.streamPolicy.aiHdEnabled,
            version: camera.streamPolicy.version,
            updatedAt: camera.streamPolicy.updatedAt,
          }
        : undefined,
    };
  }

  private buildCapabilityChange(
    field: CameraCapabilityChange['field'],
    previousEnabled: boolean | undefined,
    nextEnabled: boolean,
    enabled: boolean,
  ): CameraCapabilityChange | null {
    if (!enabled) {
      return null;
    }
    if (previousEnabled === nextEnabled) {
      return null;
    }
    return {
      field,
      previousEnabled,
      nextEnabled,
    };
  }

  private buildFlowRoleChange(
    previousFlowRole: CameraFlowRole | undefined,
    nextFlowRole: CameraFlowRole,
    enabled: boolean,
  ): CameraFlowRoleChange | null {
    if (!enabled) {
      return null;
    }
    if (previousFlowRole === nextFlowRole) {
      return null;
    }
    return {
      previousFlowRole,
      nextFlowRole,
    };
  }

  private buildAiRuleIntentChange(
    previousIntents: CameraAiRuleIntent[],
    nextIntents: CameraAiRuleIntent[],
    enabled: boolean,
  ): CameraAiRuleIntentChange | null {
    if (!enabled || this.sameStringArray(previousIntents, nextIntents)) {
      return null;
    }
    return {
      previousIntents,
      nextIntents,
    };
  }

  private async recordCapabilityAudit(
    camera: CameraEntity,
    tenantId: string,
    actorId: string,
    audit: CameraAuditMetadata,
    changes: Array<CameraCapabilityChange | null>,
  ) {
    const appliedChanges = changes.filter((change): change is CameraCapabilityChange =>
      Boolean(change),
    );
    for (const change of appliedChanges) {
      await this.policyAudit.record({
        tenantId,
        actorId,
        action: `camera.${change.field}.update`,
        decision: 'allow',
        reason: 'site_topology_camera_update',
        context: {
          cameraId: camera.id,
          agentId: camera.agentId,
          siteId: camera.siteId,
          zoneId: camera.zoneId,
          previousEnabled: change.previousEnabled,
          nextEnabled: change.nextEnabled,
        },
        requestId: audit.requestId,
        sourceIp: audit.sourceIp,
        userAgent: audit.userAgent,
        writeSource: audit.writeSource ?? 'api-gateway',
      });
    }
  }

  private async recordFlowRoleAudit(
    camera: CameraEntity,
    tenantId: string,
    actorId: string,
    audit: CameraAuditMetadata,
    change: CameraFlowRoleChange | null,
  ) {
    if (!change) {
      return;
    }
    await this.policyAudit.record({
      tenantId,
      actorId,
      action: 'camera.lpr_flow_role.update',
      decision: 'allow',
      reason: 'site_topology_camera_update',
      context: {
        cameraId: camera.id,
        agentId: camera.agentId,
        siteId: camera.siteId,
        zoneId: camera.zoneId,
        previousFlowRole: change.previousFlowRole,
        nextFlowRole: change.nextFlowRole,
      },
      requestId: audit.requestId,
      sourceIp: audit.sourceIp,
      userAgent: audit.userAgent,
      writeSource: audit.writeSource ?? 'api-gateway',
    });
  }

  private async recordAiRuleIntentAudit(
    camera: CameraEntity,
    tenantId: string,
    actorId: string,
    audit: CameraAuditMetadata,
    change: CameraAiRuleIntentChange | null,
  ) {
    if (!change) {
      return;
    }
    await this.policyAudit.record({
      tenantId,
      actorId,
      action: 'camera.ai_rule_intents.update',
      decision: 'allow',
      reason: 'site_topology_camera_update',
      context: {
        cameraId: camera.id,
        agentId: camera.agentId,
        siteId: camera.siteId,
        zoneId: camera.zoneId,
        previousIntents: change.previousIntents,
        nextIntents: change.nextIntents,
      },
      requestId: audit.requestId,
      sourceIp: audit.sourceIp,
      userAgent: audit.userAgent,
      writeSource: audit.writeSource ?? 'api-gateway',
    });
  }

  private normalizeAiRuleIntents(value: unknown): CameraAiRuleIntent[] {
    if (!Array.isArray(value)) {
      return [];
    }
    return Array.from(
      new Set(
        value
          .filter((item): item is string => typeof item === 'string')
          .map((item) => item.trim())
          .filter((item): item is CameraAiRuleIntent => AI_RULE_INTENT_SET.has(item)),
      ),
    ).sort();
  }

  private sameStringArray(left: readonly string[], right: readonly string[]) {
    return left.length === right.length && left.every((item, index) => item === right[index]);
  }
}
