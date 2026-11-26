import {GENERIC_CAMERA_AUTHORITY_COMMANDS,GenericCameraAuthorityEnrollV1Schema,GenericCameraAuthorityAckV1Schema} from '@veyviz/contracts/dist/generic-camera-authority-v1';
import {PolicyLocationMembershipResultV1Schema,PolicyLocationV1Schema} from '@veyviz/contracts/dist/policy-location-v1';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import type { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout } from 'rxjs';
import { z } from 'zod';
import { MeasurementConfigProjectionV2Schema } from '@veyviz/shared/dist/domain/measurement-v2';
import { DRAWING_PRESENTATION_LIST, DrawingPresentationResponseSchema } from '@veyviz/shared/dist/domain/drawing-presentation';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import {ref,policyHash,type ResponsePolicyV1} from './response-policy.contract';
import {POLICY_LOCATION_COMMANDS,PolicyLocationCurrentRequestV1Schema,PolicyLocationCurrentResultV1Schema,type PolicyLocationV1} from '@veyviz/contracts/dist/policy-location-v1';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import type {ResponsePolicyV2} from '@veyviz/contracts/dist/response-policy-v2';
import type {PolicyTransaction} from './response-policy.contract';
import {isV2GenericPointNoEffectShape,isV2GenericPointInitialEffectShape,isV2GenericOrderedNoEffectShape,isV2GenericOrderedInitialEffectShape} from './response-policy-v2-generic-shape';
type Projection=z.infer<typeof MeasurementConfigProjectionV2Schema>;

const CameraMetadata = z.object({ id: z.string(), tenantId: z.string(), siteId: z.string(), cameraId: z.string(),
  name: z.string().trim().min(1) }).passthrough();

export interface PolicyLedgerSourceScope {allows(policy:ResponsePolicyV1,allowed:ReadonlySet<string>,requireProvider:boolean):Promise<boolean>;}
export interface PolicyCatalogTypeScope {allowsCatalogTypes(policy:ResponsePolicyV2,allowed:ReadonlySet<string>,requireProvider:boolean,actorId:string,tx?:PolicyTransaction,requireCurrent?:boolean):Promise<boolean>;}
export interface PolicyExternalSourceScope { allows(policy:ResponsePolicyV1,allowed:ReadonlySet<string>,requireProvider:boolean):Promise<boolean>; definition?(tenantId:string,sourceId:string,allowed:ReadonlySet<string>):Promise<{typeKey:string;domainClass:ResponsePolicyV1['selectors'][number]['domainClass']}|null>; }
export class ResponsePolicyTopologyScope {
  private client?: ClientProxy;
  private externalSources?:PolicyExternalSourceScope;
  private ledgerSources?:PolicyLedgerSourceScope;
  private catalogTypes?:PolicyCatalogTypeScope;
  bindCatalogTypes(owner:PolicyCatalogTypeScope){if(this.catalogTypes&&this.catalogTypes!==owner)throw new Error('response_policy_catalog_owner_already_bound');this.catalogTypes=owner;}
  bindLedgerSources(owner:PolicyLedgerSourceScope){if(this.ledgerSources&&this.ledgerSources!==owner)throw new Error('response_policy_ledger_owner_already_bound');this.ledgerSources=owner;}
  bindExternalSources(owner:PolicyExternalSourceScope){if(this.externalSources&&this.externalSources!==owner)throw new Error('response_policy_source_owner_already_bound');this.externalSources=owner;}
  constructor(private routes?:{allows(policy:ResponsePolicyV1|ResponsePolicyV2,allowedCameraIds:ReadonlySet<string>,requireActive?:boolean):Promise<boolean>}){}

  bindNotificationRoutes(routes:NonNullable<ResponsePolicyTopologyScope['routes']>){if(this.routes&&this.routes!==routes)throw new Error('response_policy_routes_already_bound');this.routes=routes;}

  private async read(command: string, payload: Record<string, unknown>, timeoutMs=5000): Promise<unknown> {
    const tokenFile = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
    let internalToken: string | undefined;
    try { internalToken = tokenFile ? readFileSync(tokenFile, 'utf8').trim() : process.env.INTERNAL_SERVICE_TOKEN?.trim(); }
    catch { throw new Error('response_policy_unavailable'); }
    if (!internalToken) throw new Error('response_policy_unavailable');
    this.client ??= createInternalTcpClient({ hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'], defaultHost: 'topology-service' });
    try {
      return await firstValueFrom(this.client.send<unknown>({ cmd: command }, { ...payload, internalToken }).pipe(timeout(timeoutMs)));
    } catch { throw new Error('response_policy_unavailable'); }
  }

  /** Controlled owner preflight; never called from a Mongo transaction or a read route. */
  async enrollGenericCamera(tenantId:string,registryId:string,actorId:string,allowedCameraIds:ReadonlySet<string>){
    const input=GenericCameraAuthorityEnrollV1Schema.parse({version:1,tenantId,registryId,actorType:'user',actorId,
      permissionId:'alerts.response_policies.configure',allowedCameraIds:[...allowedCameraIds].sort()});
    const ack=GenericCameraAuthorityAckV1Schema.parse(await this.read(GENERIC_CAMERA_AUTHORITY_COMMANDS.enroll,input,30000));
    if(ack.tenantId!==tenantId||ack.requestHash!==ruleEpisodeHash(input)||ack.members.length!==1||ack.members[0].registryId!==registryId||ack.members[0].state!=='confirmed'||ack.members[0].result==='stale')throw new Error('response_policy_unavailable');
    return ack;
  }

  currentSourceDefinition(policy:ResponsePolicyV1,sourceId:string,allowed:ReadonlySet<string>){return this.externalSources?.definition?.(policy.tenantId,sourceId,allowed)??Promise.resolve(null);}
  async currentCameraContext(tenantId:string,registryId:string){
    const raw=await this.read('cameras.list',{tenantId,query:{cameraRef:registryId,limit:2}}) as {data?:unknown[]};
    if(!Array.isArray(raw?.data)||raw.data.length!==1)return null;
    const parsed=CameraMetadata.safeParse(raw.data[0]);if(!parsed.success)return null;const camera=parsed.data;
    if(camera.tenantId!==tenantId||camera.id!==registryId||camera.permitted===false||camera.siteArchived===true)return null;
    return {tenantId,registryId,siteId:camera.siteId,cameraId:camera.cameraId,
      ...(typeof camera.agentId==='string'?{agentId:camera.agentId}:{}),...(typeof camera.zoneId==='string'?{zoneId:camera.zoneId}:{}),
      ...(typeof camera.floorId==='string'?{floorId:camera.floorId}:{})};
  }

  async cameraIdsForSite(tenantId: string, siteId: string, allowedIds: ReadonlySet<string>): Promise<string[]> {
    if (!allowedIds.size) return [];
    const limit = 200;
    const identity = CameraMetadata.pick({id:true,tenantId:true,siteId:true});
    const seen = new Set<string>();
    const selected: string[] = [];

    for (let page = 1; ; page += 1) {
      const raw = await this.read('cameras.list', { tenantId, query: { siteId, page, limit } });
      const result = z.object({data: z.array(identity).max(limit)}).safeParse(raw);
      if (!result.success) throw new Error('response_policy_unavailable');
      for (const camera of result.data.data) {
        if (camera.tenantId !== tenantId || camera.siteId !== siteId || seen.has(camera.id))
          throw new Error('response_policy_unavailable');
        seen.add(camera.id);
        if (allowedIds.has(camera.id)) selected.push(camera.id);
      }
      if (result.data.data.length < limit || selected.length === allowedIds.size) return selected;
    }
  }

  /** The caller supplies a page already selected from the Gateway-verified camera scope. */
  async cameraChoices(tenantId: string, registryIds: string[]) {
    if (!registryIds.length) return [];
    if (registryIds.length > 10 || new Set(registryIds).size !== registryIds.length) throw new Error('response_policy_unavailable');
    // At most 11 independent owner reads run concurrently; each has the existing 5s deadline.
    const [presentationRaw, ...cameraResults] = await Promise.all([
      this.read(DRAWING_PRESENTATION_LIST, { tenantId, registryIds }),
      ...registryIds.map(cameraRef => this.read('cameras.list', { tenantId, query: { cameraRef, limit: 2 } })),
    ]);
    const presentation = DrawingPresentationResponseSchema.safeParse(presentationRaw);
    if (!presentation.success || presentation.data.tenantId !== tenantId || presentation.data.items.length !== registryIds.length ||
      new Set(presentation.data.items.map(item => item.registryId)).size !== registryIds.length)
      throw new Error('response_policy_unavailable');
    return registryIds.map((registryId, index) => {
      const result = cameraResults[index] as { data?: unknown };
      if (!Array.isArray(result?.data) || result.data.length !== 1) throw new Error('response_policy_unavailable');
      const parsed = CameraMetadata.safeParse(result.data[0]);
      const owner = presentation.data.items.find(item => item.registryId === registryId);
      if (!parsed.success || parsed.data.id !== registryId || parsed.data.tenantId !== tenantId ||
        !owner || owner.siteId !== parsed.data.siteId) throw new Error('response_policy_unavailable');
      return { registryId, name: parsed.data.name, siteId: parsed.data.siteId };
    });
  }

  async catalog(tenantId: string, registryId: string) {
    const projectionRead = async () => {
      const result = await this.read('measurement-config-projection.read', { tenantId, registryId }) as { data?: unknown };
      const parsed = MeasurementConfigProjectionV2Schema.safeParse(result?.data);
      if (!parsed.success || parsed.data.tenantId !== tenantId || parsed.data.registryId !== registryId)
        throw new Error('response_policy_unavailable');
      return parsed.data;
    };
    const projection = await projectionRead();
    // The owner has already checked the exact canonical ID against the verified human scope.
    // cameras.list applies this bounded tenant-scoped filter; raw metadata never leaves this owner.
    const cameraResult = await this.read('cameras.list', { tenantId, query: { cameraRef: registryId, limit: 2 } }) as { data?: unknown };
    if (!Array.isArray(cameraResult?.data) || cameraResult.data.length !== 1) throw new Error('response_policy_unavailable');
    const parsedCamera = CameraMetadata.safeParse(cameraResult.data[0]);
    if (!parsedCamera.success) throw new Error('response_policy_unavailable');
    const camera = parsedCamera.data;
    if (camera.id !== registryId || camera.tenantId !== tenantId || camera.siteId !== projection.siteId ||
      camera.cameraId !== projection.cameraId)
      throw new Error('response_policy_unavailable');
    const presentation = DrawingPresentationResponseSchema.safeParse(await this.read(DRAWING_PRESENTATION_LIST, { tenantId, registryIds: [registryId] }));
    if (!presentation.success || presentation.data.tenantId !== tenantId || presentation.data.items.length !== 1 ||
      presentation.data.items[0].registryId !== registryId || presentation.data.items[0].siteId !== projection.siteId)
      throw new Error('response_policy_unavailable');
    const names = presentation.data.items[0].geometries;
    const drawings = projection.geometries.map(geometry => {
      const matches = names.filter(item => item.geometryId === geometry.geometryId);
      if (geometry.tenantId !== tenantId || geometry.siteId !== projection.siteId || geometry.registryId !== registryId ||
        geometry.cameraId !== projection.cameraId || matches.length !== 1 || !matches[0].name?.trim())
        throw new Error('response_policy_unavailable');
      const rules = projection.rules.filter(rule => rule.geometryId === geometry.geometryId && rule.active && rule.enabled &&
        rule.reviewStatus === 'approved' && rule.tenantId === tenantId && rule.registryId === registryId &&
        rule.cameraId === projection.cameraId && projection.geometryRevisionIdByRuleId[rule.ruleId] === geometry.geometryRevisionId)
        .map(rule => {
          if (!rule.name.trim()) throw new Error('response_policy_unavailable');
          return { ruleId: rule.ruleId, ruleRevisionId: rule.ruleRevisionId, name: rule.name,
          ...(rule.alertTypeKey ? { alertTypeKey: rule.alertTypeKey } : {}),
          predicates: rule.condition.predicates.map((predicate, predicateIndex) => ({ predicateIndex, predicate })) };
        });
      if (new Set(rules.map(rule => rule.ruleId)).size !== rules.length) throw new Error('response_policy_unavailable');
      return { geometryId: geometry.geometryId, geometryRevisionId: geometry.geometryRevisionId,geometryHash:geometry.geometryHash,
        calibrationVersion: projection.calibrationVersion, name: matches[0].name!, rules };
    });
    if (new Set(drawings.map(drawing => JSON.stringify([drawing.geometryId, drawing.geometryRevisionId]))).size !== drawings.length)
      throw new Error('response_policy_unavailable');
    // Topology stamps every projection read with its observation time.
    const { projectedAt: _observedAt, ...initialContent } = projection;
    const { projectedAt: _recheckedAt, ...currentContent } = await projectionRead();
    if (!isDeepStrictEqual(currentContent, initialContent)) throw new Error('response_policy_unavailable');
    return { camera: { registryId, name: camera.name, siteId: projection.siteId }, drawings };
  }

  private selectorIds(policy:ResponsePolicyV1|ResponsePolicyV2,allowedCameraIds:ReadonlySet<string>,requirePurpose:boolean){
    if(policy.selectors.some(selector=>!selector.registryIds.length||new Set(selector.registryIds).size!==selector.registryIds.length||
      (selector.kind==='rule'?((requirePurpose&&selector.predicateIndex===undefined)||selector.ruleRevisions?.length!==1):
      !['external_alert','ledger_overdue',...(policy.schemaVersion==='responsePolicyV2'?['alert_type']:[])].includes(selector.kind)||selector.ruleRevisions!==undefined||selector.predicateIndex!==undefined)))return null;
    const ids=[...new Set(policy.selectors.flatMap(selector=>selector.registryIds))].sort();
    return ids.length>0&&ids.length<=64&&ids.every(id=>allowedCameraIds.has(id))?ids:null;
  }
  private async projection(tenantId:string,siteId:string,registryId:string){
    const response=await this.read('measurement-config-projection.read',{tenantId,registryId}) as {data?:unknown};
    const parsed=MeasurementConfigProjectionV2Schema.safeParse(response?.data);
    return parsed.success&&parsed.data.tenantId===tenantId&&parsed.data.siteId===siteId&&parsed.data.registryId===registryId?parsed.data:null;
  }
  private rule(projection:Projection,selector:Pick<ResponsePolicyV1['selectors'][number],'sourceId'|'ruleRevisions'|'predicateIndex'|'domainClass'>,requirePurpose:boolean){
    const rules=projection.rules.filter(rule=>rule.ruleId===selector.sourceId),rule=rules[0],index=selector.predicateIndex??0;
    return rules.length===1&&rule.ruleRevisionId===selector.ruleRevisions![0]&&rule.tenantId===projection.tenantId&&rule.registryId===projection.registryId&&
      rule.cameraId===projection.cameraId&&rule.calibrationVersion===projection.calibrationVersion&&rule.active&&rule.enabled&&rule.reviewStatus==='approved'&&Number.isSafeInteger(index)&&index>=0&&index<rule.condition.predicates.length&&
      (!requirePurpose||rule.condition.predicates[index].purpose===selector.domainClass)?rule:null;
  }
  private async currentLocation(policy:Pick<ResponsePolicyV1,'tenantId'|'location'>,actorRef:string,allowedCameraIds:ReadonlySet<string>){
    const request=PolicyLocationCurrentRequestV1Schema.safeParse({tenantId:policy.tenantId,locationId:policy.location.id,revisionId:policy.location.revision,
      actorId:actorRef,actorType:'user',permissionId:'alerts.response_policies.read',allowedCameraIds:[...allowedCameraIds].sort()});
    if(!request.success)return null;
    const parsed=PolicyLocationCurrentResultV1Schema.safeParse(await this.read(POLICY_LOCATION_COMMANDS.current,request.data));
    if(!parsed.success)return null;const location=parsed.data.data.location,{revisionId,payloadHash,...body}=location;
    if(!location.enabled||location.tenantId!==policy.tenantId||location.siteId!==policy.location.siteId||location.locationId!==policy.location.id||revisionId!==policy.location.revision||
      revisionId!==`policy-location-revision:${payloadHash}`||ruleEpisodeHash(body)!==payloadHash||location.members.some(member=>!allowedCameraIds.has(member.registryId)))return null;
    return location;
  }
  async sourceLocationContext(tenantId:string,location:ResponsePolicyV1['location'],registryIds:string[],actorRef:string,allowed:ReadonlySet<string>){
    if(!registryIds.length||registryIds.some(id=>!allowed.has(id)))return null;
    if(location.kind==='named_location'){
      const current=await this.currentLocation({tenantId,location},actorRef,allowed);
      return current&&registryIds.every(id=>current.members.some(member=>member.registryId===id))?current:null;
    }
    if(registryIds.length!==1)return null;
    if(location.kind==='camera'){
      const camera=await this.currentCameraContext(tenantId,registryIds[0]);
      return camera&&location.id===camera.registryId&&location.siteId===camera.siteId&&location.revision===`camera-scope:${ruleEpisodeHash(camera)}`?camera:null;
    }
    if(location.kind!=='drawing')return null;
    const projection=await this.projection(tenantId,location.siteId,registryIds[0]);
    const geometries=projection?.geometries.filter(item=>item.geometryId===location.id&&item.geometryRevisionId===location.revision)??[];
    return geometries.length===1?geometries[0]:null;
  }
  async namedLocationSnapshot(policy:ResponsePolicyV1|ResponsePolicyV2,actorRef:string|undefined,allowedCameraIds:ReadonlySet<string>,requirePurpose=true,tx?:PolicyTransaction,requireProvider=requirePurpose):Promise<PolicyLocationV1|null>{
    if(policy.location.kind!=='named_location'||!ref.safeParse(actorRef).success||!this.selectorIds(policy,allowedCameraIds,requirePurpose))return null;
    if(policy.schemaVersion==='responsePolicyV2'){
      if(policy.selectors.some(selector=>!['rule','alert_type'].includes(selector.kind))||
        policy.selectors.some(selector=>selector.kind==='alert_type')&&(!this.catalogTypes||!await this.catalogTypes.allowsCatalogTypes(policy,allowedCameraIds,requireProvider,actorRef!,tx,requirePurpose)))return null;
    }else{
      if(policy.selectors.some(selector=>selector.kind==='ledger_overdue')&&(!this.ledgerSources||!await this.ledgerSources.allows(policy,allowedCameraIds,requirePurpose)))return null;
      if(policy.selectors.some(selector=>selector.kind==='external_alert')&&(!this.externalSources||!await this.externalSources.allows(policy,allowedCameraIds,requirePurpose)))return null;
    }
    const location=await this.currentLocation(policy,actorRef!,allowedCameraIds);if(!location)return null;
    if(policy.selectors.some(selector=>selector.registryIds.some(id=>!location.members.some(member=>member.registryId===id))))return null;
    const registryIds=[...new Set(location.members.map(member=>member.registryId))],projections=new Map<string,Projection>();
    const reads=await Promise.all(registryIds.map(async registryId=>({registryId,projection:await this.projection(policy.tenantId,policy.location.siteId,registryId)})));
    for(const read of reads){if(!read.projection)return null;projections.set(read.registryId,read.projection);}
    for(const member of location.members){
      const projection=projections.get(member.registryId)!,geometries=projection.geometries.filter(geometry=>geometry.geometryId===member.geometryId),geometry=geometries[0];
      if(geometries.length!==1||geometry.geometryRevisionId!==member.geometryRevisionId||geometry.geometryHash!==member.geometryHash||geometry.calibrationVersion!==member.calibrationVersion||
        projection.calibrationVersion!==member.calibrationVersion||geometry.tenantId!==policy.tenantId||geometry.siteId!==policy.location.siteId||geometry.registryId!==member.registryId||geometry.cameraId!==projection.cameraId)return null;
    }
    for(const selector of policy.selectors.filter(selector=>selector.kind==='rule'))for(const registryId of selector.registryIds){
      const projection=projections.get(registryId);if(!projection)return null;const rule=this.rule(projection,selector,requirePurpose);if(!rule)return null;
      const members=location.members.filter(member=>member.registryId===registryId&&member.geometryId===rule.geometryId);
      if(members.length!==1||projection.geometryRevisionIdByRuleId[rule.ruleId]!==members[0].geometryRevisionId)return null;
    }
    const fresh=await this.currentLocation(policy,actorRef!,allowedCameraIds);
    return fresh&&ruleEpisodeHash(fresh)===ruleEpisodeHash(location)?fresh:null;
  }
  async allows(policy: ResponsePolicyV1, allowedCameraIds: ReadonlySet<string>, requirePurpose = false,actorRef?:string): Promise<boolean> {
    const ids=this.selectorIds(policy,allowedCameraIds,requirePurpose);if(!ids)return false;
    if(policy.selectors.some(selector=>selector.kind==='ledger_overdue')&&(!this.ledgerSources||!await this.ledgerSources.allows(policy,allowedCameraIds,requirePurpose)))return false;
    if(policy.selectors.some(selector=>selector.kind==='external_alert')&&(!this.externalSources||!await this.externalSources.allows(policy,allowedCameraIds,requirePurpose)))return false;
    if((policy.notifications!==undefined||policy.stages.some(stage=>stage.routeRefs.length))&&(!this.routes||!await this.routes.allows(policy,allowedCameraIds,requirePurpose)))return false;
    if(policy.location.kind==='named_location')return !!await this.namedLocationSnapshot(policy,actorRef,allowedCameraIds,requirePurpose);
    if(policy.location.kind!=='drawing'||ids.length!==1||policy.selectors.some(selector=>selector.registryIds.length!==1))return false;
    const projection=await this.projection(policy.tenantId,policy.location.siteId,ids[0]);if(!projection)return false;
    const geometries=projection.geometries.filter(item=>item.geometryId===policy.location.id),geometry=geometries[0];
    if(geometries.length!==1||geometry.geometryRevisionId!==policy.location.revision||geometry.tenantId!==policy.tenantId||geometry.siteId!==policy.location.siteId||
      geometry.registryId!==ids[0]||geometry.cameraId!==projection.cameraId||geometry.calibrationVersion!==projection.calibrationVersion)return false;
    return policy.selectors.filter(selector=>selector.kind==='rule').every(selector=>{const rule=this.rule(projection,selector,requirePurpose);return !!rule&&rule.geometryId===geometry.geometryId&&projection.geometryRevisionIdByRuleId[rule.ruleId]===geometry.geometryRevisionId;});
  }

  async allowsV2(policy:ResponsePolicyV2,allowedCameraIds:ReadonlySet<string>,requirePurpose=false,actorRef?:string,tx?:PolicyTransaction,requireProvider=requirePurpose):Promise<boolean>{
    const ids=this.selectorIds(policy,allowedCameraIds,requirePurpose);
    if(!ids||!ref.safeParse(actorRef).success||policy.selectors.some(selector=>!['rule','alert_type'].includes(selector.kind)))return false;
    if(policy.selectors.some(selector=>selector.kind==='alert_type')&&(!this.catalogTypes||!await this.catalogTypes.allowsCatalogTypes(policy,allowedCameraIds,requireProvider,actorRef!,tx,requirePurpose)))return false;
    if((policy.notifications!==undefined||policy.stages.some(stage=>stage.routeRefs.length))&&(!this.routes||!await this.routes.allows(policy,allowedCameraIds,requirePurpose)))return false;
    if(policy.location.kind==='named_location')return !!await this.namedLocationSnapshot(policy,actorRef,allowedCameraIds,requirePurpose,tx,requireProvider);
    if(policy.location.kind==='camera')return !policy.selectors.some(selector=>selector.kind==='rule')&&
      !!await this.sourceLocationContext(policy.tenantId,policy.location,ids,actorRef!,allowedCameraIds);
    if(policy.location.kind!=='drawing'||ids.length!==1||policy.selectors.some(selector=>selector.registryIds.length!==1))return false;
    const projection=await this.projection(policy.tenantId,policy.location.siteId,ids[0]);if(!projection)return false;
    const geometries=projection.geometries.filter(item=>item.geometryId===policy.location.id),geometry=geometries[0];
    if(geometries.length!==1||geometry.geometryRevisionId!==policy.location.revision||geometry.tenantId!==policy.tenantId||geometry.siteId!==policy.location.siteId||
      geometry.registryId!==ids[0]||geometry.cameraId!==projection.cameraId||geometry.calibrationVersion!==projection.calibrationVersion)return false;
    return policy.selectors.filter(selector=>selector.kind==='rule').every(selector=>{const rule=this.rule(projection,selector,requirePurpose);return !!rule&&rule.geometryId===geometry.geometryId&&projection.geometryRevisionIdByRuleId[rule.ruleId]===geometry.geometryRevisionId;});
  }

  /** The initial V2 runtime consumes only an opening of a single-predicate native rule. */
  async allowsNativeOccurrenceV2(policy:ResponsePolicyV2,allowedCameraIds:ReadonlySet<string>,actorRef:string,tx?:PolicyTransaction):Promise<boolean>{
    const selector=policy.selectors[0];
    if(policy.location.kind!=='drawing'||policy.selectors.length!==1||selector.kind!=='rule'||selector.registryIds.length!==1||
      selector.predicateIndex!==0||!await this.allowsV2(policy,allowedCameraIds,true,actorRef,tx))return false;
    const first=await this.projection(policy.tenantId,policy.location.siteId,selector.registryIds[0]);
    if(!first)return false;const rule=this.rule(first,selector,true);
    if(!rule||rule.condition.predicates.length!==1||rule.geometryId!==policy.location.id)return false;
    const second=await this.projection(policy.tenantId,policy.location.siteId,selector.registryIds[0]);
    return !!second&&policyHash(first)===policyHash(second);
  }

  /** Catalog identity and camera scope remain current; provider readiness is the runtime capability. */
  async allowsGenericPointV2(policy:ResponsePolicyV2,allowedCameraIds:ReadonlySet<string>,actorRef:string,tx?:PolicyTransaction){
    return (isV2GenericPointNoEffectShape(policy)||isV2GenericPointInitialEffectShape(policy)||isV2GenericOrderedNoEffectShape(policy)||isV2GenericOrderedInitialEffectShape(policy))&&await this.allowsV2(policy,allowedCameraIds,true,actorRef,tx,false);
  }

  /** Background current membership uses an actual stored published policy, never a human actor alias. */
  async publishedSourceLocationCurrent(policy:ResponsePolicyV1|ResponsePolicyV2,storedLocation?:unknown){
    if(policy.schemaVersion==='responsePolicyV2'&&policy.location.kind==='camera'){
      const camera=await this.currentCameraContext(policy.tenantId,policy.location.id);
      return !!camera&&camera.siteId===policy.location.siteId&&policy.location.revision===`camera-scope:${ruleEpisodeHash(camera)}`&&
        policy.selectors.every(selector=>selector.registryIds.every(id=>id===camera.registryId));
    }
    if(policy.location.kind==='named_location'){
      const parsed=PolicyLocationV1Schema.safeParse(storedLocation);if(!parsed.success)return false;const location=parsed.data;
      const proof=PolicyLocationMembershipResultV1Schema.safeParse(await this.read(POLICY_LOCATION_COMMANDS.verify,{purpose:'published_policy_membership',tenantId:policy.tenantId,
        locationId:policy.location.id,siteId:policy.location.siteId,revisionId:policy.location.revision,policyId:policy.policyId,policyRevision:policy.revision,policyHash:policyHash(policy),members:location.members}));
      const members=[...location.members].sort((a,b)=>a.registryId.localeCompare(b.registryId)||a.geometryId.localeCompare(b.geometryId));
      const body={version:1 as const,tenantId:policy.tenantId,locationId:policy.location.id,revisionId:policy.location.revision,policyId:policy.policyId,policyRevision:policy.revision,policyHash:policyHash(policy),membersDigest:ruleEpisodeHash(members),quality:'current_at_owner_snapshot' as const};
      return proof.success&&location.tenantId===policy.tenantId&&location.siteId===policy.location.siteId&&location.locationId===policy.location.id&&location.revisionId===policy.location.revision&&
        policy.selectors.every(selector=>selector.registryIds.every(id=>location.members.some(member=>member.registryId===id)))&&ruleEpisodeHash(proof.data.data)===ruleEpisodeHash({...body,proofHash:ruleEpisodeHash(body)});
    }
    const ids=[...new Set(policy.selectors.flatMap(selector=>selector.registryIds))];if(policy.location.kind!=='drawing'||ids.length!==1)return false;
    const projection=await this.projection(policy.tenantId,policy.location.siteId,ids[0]);
    return !!projection&&projection.geometries.some(geometry=>geometry.geometryId===policy.location.id&&geometry.geometryRevisionId===policy.location.revision&&geometry.calibrationVersion===projection.calibrationVersion);
  }

  async onModuleDestroy() { await this.client?.close(); }
}
