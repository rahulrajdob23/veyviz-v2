import {isV2GenericPointNoEffectShape,isV2GenericPointInitialEffectShape,isV2GenericOrderedNoEffectShape,isV2GenericOrderedInitialEffectShape} from './response-policy-v2-generic-shape';
import {GenericProducerTimeOwner} from './response-policy-v2-producer-time.owner';
import {GenericProducerTimeAccess} from './response-policy-v2-producer-time-access';
import {GenericCameraScopeProjection} from './response-policy-v2-generic-camera-authority';
import {PolicyProducerTimeReadRequestSchema,PolicyProducerTimeSaveRequestSchema,PolicyProducerTimeResultSchema} from '@veyviz/contracts/dist/response-policy-producer-time-v1';
import {sourceControlPolicyId} from '../notification-decisions/source-owner/notification-source-owner.contract';
import type {ResolutionExecutionCapability} from '../notification-decisions/policy-resolution-capability';
import type {ResponsePolicyRuntimeAdmission} from './response-policy-runtime-admission';
import type {ResponsePolicySourceOwner} from './response-policy-source.owner';
import { ForbiddenException } from '@nestjs/common';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { requireInternalServiceToken, type InternalMessage } from '../domains/internal-auth';
import { ref, type PolicyStore, type PolicyTransaction, type ResponsePolicyV1, type CaseState, type ActionableFact } from './response-policy.contract';
import { ResponsePolicyService } from './response-policy.service';
import { MongoResponsePolicyCatalog,MongoResponsePolicyStore } from './response-policy.store';
import type {Connection} from 'mongoose';
import { ResponsePolicyTopologyScope } from './response-policy.topology-scope';
import { ResponsePolicyConfigAuthority } from './response-policy.config-authority';
import { ResponsePolicyCatalogAlertTypeV2Schema,ResponsePolicySchema,type ResponsePolicy } from '@veyviz/contracts/dist/response-policy-v2';

type PolicyRequest = InternalMessage & { actorId?: string; actorType?: string; permissionId?: string; allowedCameraIds?: string[] };

export class ResponsePolicyOwner {
  private readonly supportedPolicySchemas=['responsePolicyV1','responsePolicyV2'] as const;
  constructor(private readonly store: PolicyStore, private readonly policyCatalog: MongoResponsePolicyCatalog,
    private readonly topology: ResponsePolicyTopologyScope,private readonly runtime?:ResponsePolicyRuntimeAdmission,private readonly sources?:ResponsePolicySourceOwner,
    private readonly projectResult?:(tx:PolicyTransaction,policy:ResponsePolicyV1,state:CaseState,actionables:ActionableFact[])=>Promise<void>,private readonly resolutionCapability?:ResolutionExecutionCapability,
    private readonly producerTime?:GenericProducerTimeOwner,private readonly producerTimeCamera?:GenericCameraScopeProjection,private readonly producerTimeAccess?:GenericProducerTimeAccess,private readonly orderedAvailable:()=>boolean=()=>false) {}

  supportsProducerTime(connection:Connection,owner:GenericProducerTimeOwner,access:GenericProducerTimeAccess,camera:GenericCameraScopeProjection){return this.store instanceof MongoResponsePolicyStore&&this.store.usesConnection(connection)&&owner.usesConnection(connection)&&this.producerTime===owner&&this.producerTimeAccess===access&&this.producerTimeCamera===camera;}

  private actor(payload: PolicyRequest, permissionId: 'alerts.response_policies.read' | 'alerts.response_policies.configure') {
    requireInternalServiceToken(payload);
    const tenantId = ref.parse(payload.tenantId);
    if (payload.actorType !== 'user' || payload.permissionId !== permissionId || !Array.isArray(payload.allowedCameraIds) ||
      payload.allowedCameraIds.length > 1000)
      throw new ForbiddenException('response_policy_denied');
    const actorRef = ref.parse(payload.actorId);
    const allowedCameraIds = new Set(payload.allowedCameraIds.map(id => ref.parse(id)));
    return { tenantId, actorRef, allowedCameraIds };
  }

  private service(scope: { tenantId: string; actorRef: string; allowedCameraIds: ReadonlySet<string> }) {
    return new ResponsePolicyService(this.store, new ResponsePolicyConfigAuthority(scope, this.topology,this.runtime),undefined,undefined,Date.now,undefined,this.projectResult,undefined,this.resolutionCapability);
  }
  private async available(tenantId:string,policy:ResponsePolicy,allowed:ReadonlySet<string>,actorRef:string){
    if(policy.schemaVersion==='responsePolicyV1')return this.runtime?.current(tenantId,policy,undefined,allowed)??false;
    try{if(!this.runtime||typeof this.runtime.currentV2!=='function')return false;
      const allowedPolicy=isV2GenericPointNoEffectShape(policy)||isV2GenericPointInitialEffectShape(policy)||isV2GenericOrderedNoEffectShape(policy)||isV2GenericOrderedInitialEffectShape(policy)?await this.topology.allowsGenericPointV2(policy,allowed,actorRef):
        typeof this.topology.allowsNativeOccurrenceV2==='function'&&await this.topology.allowsNativeOccurrenceV2(policy,allowed,actorRef);
      return allowedPolicy&&await this.runtime.currentV2(tenantId,policy,undefined,allowed);}
    catch{return false;}
  }

  private async producerTimeScope(payload:PolicyRequest,body:unknown){
    const actor=this.actor(payload,'alerts.response_policies.configure');
    const input=PolicyProducerTimeReadRequestSchema.parse(body);
    if(!actor.allowedCameraIds.has(input.registryId)||!(this.producerTime instanceof GenericProducerTimeOwner)||
      !(this.producerTimeCamera instanceof GenericCameraScopeProjection)||!(this.producerTimeAccess instanceof GenericProducerTimeAccess))throw new ForbiddenException('response_policy_denied');
    if(!await this.producerTimeAccess.current(actor.tenantId,input.registryId,actor.actorRef,input.clientId))throw new ForbiddenException('response_policy_denied');
    const camera=await this.topology.currentCameraContext(actor.tenantId,input.registryId);if(!camera||camera.tenantId!==actor.tenantId||camera.registryId!==input.registryId)throw new Error('response_policy_unavailable');
    return {...actor,...input,camera};
  }
  async readProducerTime(payload:PolicyRequest & {body:unknown}){
    const scope=await this.producerTimeScope(payload,payload.body);
    return this.store.transaction(scope.tenantId,sourceControlPolicyId(scope.tenantId),async tx=>{
      if(!tx.session)throw new Error('response_policy_unavailable');await this.producerTimeCamera!.useCurrentInSession(tx.session,scope.tenantId,scope.registryId,scope.camera.siteId);
      const data=await this.producerTime!.readInSession(tx.session,{tenantId:scope.tenantId,registryId:scope.registryId,principalId:scope.clientId});
      return PolicyProducerTimeResultSchema.parse({data,orderedRuntimeAvailable:!!data?.enabled&&this.orderedAvailable()===true});
    });
  }
  async saveProducerTime(payload:PolicyRequest & {body:unknown}){
    const input=PolicyProducerTimeSaveRequestSchema.parse(payload.body);
    const scope=await this.producerTimeScope(payload,{registryId:input.registryId,clientId:input.clientId});
    await this.topology.enrollGenericCamera(scope.tenantId,scope.registryId,scope.actorRef,scope.allowedCameraIds);
    return this.store.transaction(scope.tenantId,sourceControlPolicyId(scope.tenantId),async tx=>{
      if(!tx.session)throw new Error('response_policy_unavailable');await this.producerTimeCamera!.useCurrentInSession(tx.session,scope.tenantId,scope.registryId,scope.camera.siteId);
      const head=await this.producerTime!.writeInSession(tx.session,{tenantId:scope.tenantId,registryId:scope.registryId,principalId:scope.clientId},input.expectedRevision,input.assumptions,input.enabled);
      return PolicyProducerTimeResultSchema.parse({data:{registryId:scope.registryId,clientId:scope.clientId,revision:head.revision,enabled:head.enabled,assumptions:input.assumptions},orderedRuntimeAvailable:head.enabled&&this.orderedAvailable()===true});
    });
  }

  async list(payload: PolicyRequest & { cursor?: string; limit?: number }) {
    const scope = this.actor(payload, 'alerts.response_policies.read');
    const cursor = payload.cursor ?? '', limit = payload.limit ?? 50;
    if (cursor !== '' || !Number.isSafeInteger(limit) || limit < 1 || limit > 100)
      throw new ForbiddenException('response_policy_denied');
    const service = this.service(scope);
    const policies = [];
    for (const id of await this.policyCatalog.listCandidates(scope.tenantId)) {
      try { policies.push(await service.readPolicy(scope.tenantId, id, scope.actorRef)); }
      catch (error) { if (!(error instanceof Error) || error.message !== 'response_policy_denied') throw error; }
      if (policies.length > limit) throw new Error('response_policy_unavailable');
    }
    return { data: { policies, nextCursor: '' }, runtimeAvailable: policies.every(policy=>policy.schemaVersion==='responsePolicyV1')&&(await this.runtime?.current(scope.tenantId)??false),supportedPolicySchemas:this.supportedPolicySchemas };
  }

  async read(payload: PolicyRequest & { policyId: string; revision?: number }) {
    const scope = this.actor(payload, 'alerts.response_policies.read');
    const data=await this.service(scope).readPolicy(scope.tenantId,ref.parse(payload.policyId),scope.actorRef,payload.revision);
    return {data,runtimeAvailable:await this.available(scope.tenantId,data,scope.allowedCameraIds,scope.actorRef),supportedPolicySchemas:this.supportedPolicySchemas};
  }

  async catalog(payload: PolicyRequest & { registryId: string }) {
    const scope = this.actor(payload, 'alerts.response_policies.read');
    const registryId = ref.parse(payload.registryId);
    if (!scope.allowedCameraIds.has(registryId)) throw new ForbiddenException('response_policy_denied');
    const catalog=await this.topology.catalog(scope.tenantId,registryId);
    const external=this.sources?await this.sources.choices({...payload,body:{registryId}}):{data:[]};
    const types=this.sources?await this.sources.catalogTypeChoices({...payload,body:{registryId}}):{data:[]};
    return {data:{...catalog,externalSources:external.data,
      catalogAlertTypes:types.data.map(value=>ResponsePolicyCatalogAlertTypeV2Schema.parse(value)),
      catalogAlertTypesAvailable:Boolean(this.sources)},runtimeAvailable:await this.runtime?.current(scope.tenantId)??false,supportedPolicySchemas:this.supportedPolicySchemas};
  }

  async cameras(payload: PolicyRequest & { cursor?: string; limit?: number; siteId?: string }) {
    const scope = this.actor(payload, 'alerts.response_policies.read');
    const limit = payload.limit ?? 10;
    const site = ref.optional().safeParse(payload.siteId);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10 || !site.success)
      throw new ForbiddenException('response_policy_denied');
    const siteId = site.data;
    const ids = (siteId
      ? await this.topology.cameraIdsForSite(scope.tenantId, siteId, scope.allowedCameraIds)
      : [...scope.allowedCameraIds]).sort();
    const scopeKey = [scope.tenantId, scope.actorRef, ids, ...(siteId ? [siteId] : [])];
    const scopeHash = createHash('sha256').update(JSON.stringify(scopeKey)).digest('hex');
    const sign = (body: string) => createHmac('sha256', payload.internalToken!.trim())
      .update('response-policy-cameras-cursor-v1\0').update(body).digest();
    let offset = 0;
    if (payload.cursor !== undefined) {
      try {
        if (typeof payload.cursor !== 'string' || payload.cursor.length > 1024) throw new Error();
        const parts = payload.cursor.split('.');
        if (parts.length !== 2 || !parts.every(part => /^[A-Za-z0-9_-]+$/.test(part))) throw new Error();
        const supplied = Buffer.from(parts[1], 'base64url'), expected = sign(parts[0]);
        if (supplied.toString('base64url') !== parts[1] || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) throw new Error();
        const decoded = Buffer.from(parts[0], 'base64url');
        if (decoded.toString('base64url') !== parts[0]) throw new Error();
        const cursor: unknown = JSON.parse(decoded.toString('utf8'));
        if (!cursor || typeof cursor !== 'object' || Array.isArray(cursor) ||
          Object.keys(cursor).sort().join(',') !== 'offset,scopeHash,v') throw new Error();
        const value = cursor as { v: unknown; offset: unknown; scopeHash: unknown };
        if (value.v !== 1 || value.scopeHash !== scopeHash || !Number.isSafeInteger(value.offset) ||
          (value.offset as number) < 1 || (value.offset as number) >= ids.length) throw new Error();
        offset = value.offset as number;
      } catch { throw new ForbiddenException('response_policy_denied'); }
    }
    const page = ids.slice(offset, offset + limit);
    const items = page.length ? await this.topology.cameraChoices(scope.tenantId, page) : [];
    if (siteId && items.some(item => item.siteId !== siteId)) throw new Error('response_policy_unavailable');
    const nextOffset = offset + page.length;
    let nextCursor: string | null = null;
    if (nextOffset < ids.length) {
      const body = Buffer.from(JSON.stringify({ v: 1, offset: nextOffset, scopeHash })).toString('base64url');
      nextCursor = `${body}.${sign(body).toString('base64url')}`;
    }
    return { data: { items, nextCursor }, runtimeAvailable: await this.runtime?.current(scope.tenantId)??false };
  }

  async save(payload: PolicyRequest & { policy: unknown; expectedRevision: number; commandId: string }) {
    const scope = this.actor(payload, 'alerts.response_policies.configure'), policy = ResponsePolicySchema.parse(payload.policy);
    if (policy.tenantId !== scope.tenantId) throw new ForbiddenException('response_policy_denied');
    if(policy.schemaVersion==='responsePolicyV2'&&policy.state==='published'&&(isV2GenericPointNoEffectShape(policy)||isV2GenericPointInitialEffectShape(policy)||isV2GenericOrderedNoEffectShape(policy)||isV2GenericOrderedInitialEffectShape(policy))){
      if(policy.location.kind!=='camera'||!this.runtime||!await this.runtime.currentV2(scope.tenantId,policy,undefined,scope.allowedCameraIds)||
        !await this.topology.allowsGenericPointV2(policy,scope.allowedCameraIds,scope.actorRef))throw new Error('response_policy_unavailable');
      await this.topology.enrollGenericCamera(scope.tenantId,policy.location.id,scope.actorRef,scope.allowedCameraIds);
    }
    return { data: await this.service(scope).savePolicy(policy, payload.expectedRevision, scope.actorRef, ref.parse(payload.commandId)),
      runtimeAvailable: await this.available(scope.tenantId,policy,scope.allowedCameraIds,scope.actorRef),supportedPolicySchemas:this.supportedPolicySchemas };
  }

  async withdraw(payload: PolicyRequest & { policyId: string; expectedRevision: number }) {
    const scope = this.actor(payload, 'alerts.response_policies.configure');
    return { data: await this.service(scope).withdraw(scope.tenantId, ref.parse(payload.policyId), scope.actorRef, payload.expectedRevision),
      runtimeAvailable: await this.runtime?.current(scope.tenantId)??false };
  }

  async preview(payload: PolicyRequest & { policy: unknown; facts: unknown[]; now: number; simulation?: unknown }) {
    const scope = this.actor(payload, 'alerts.response_policies.read'), policy = ResponsePolicySchema.parse(payload.policy);
    if (policy.tenantId !== scope.tenantId || !Array.isArray(payload.facts) || !Number.isSafeInteger(payload.now) || payload.now < 0)
      throw new ForbiddenException('response_policy_denied');
    return { data: await this.service(scope).previewForActor(scope.actorRef, policy, payload.facts, payload.now, payload.simulation),
      runtimeAvailable: await this.available(scope.tenantId,policy,scope.allowedCameraIds,scope.actorRef),supportedPolicySchemas:this.supportedPolicySchemas };
  }
}
