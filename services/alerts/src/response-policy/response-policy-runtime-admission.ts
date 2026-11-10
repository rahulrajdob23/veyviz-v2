import type {ResponseConditionNode} from '@veyviz/contracts/dist/response-policy-v1';
import {isResolutionExecutionCapability,type ResolutionExecutionCapability} from '../notification-decisions/policy-resolution-capability';
import type {PolicyLedgerSourceScope} from './response-policy.topology-scope';
import type {Connection} from 'mongoose';
import {AlertTriageGenerationEntity} from '../models/alert-triage.model';
import {assertWorkspaceActive} from '../services/alerts-workspace.store';
import {RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from './response-policy.store';
import {SourceControlSchema,SourceDrainReceiptSchema,sourceControlPolicyId,SOURCE_CONTROL_KIND,SOURCE_DRAIN_KIND} from '../notification-decisions/source-owner/notification-source-owner.contract';
import {touchActiveAlertsTenant} from '../notification-decisions/alerts-tenant-fence';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import type {PolicyTransaction,ResponsePolicyV1} from './response-policy.contract';
import type {ResponsePolicySourceOwner} from './response-policy-source.owner';
import type {ResponsePolicyV2} from '@veyviz/contracts/dist/response-policy-v2';
import {isV2NativeOccurrence} from './response-policy-v2-native-capability';
import {isV2NativeNoEffectShape} from './response-policy-v2-native-shape';
import {isV2GenericPoint,isV2GenericInitialEffects,isV2GenericOrdered} from './response-policy-v2-generic-capability';
import type {GenericProducerTimeOwner} from './response-policy-v2-producer-time.owner';
import {isV2GenericPointNoEffectShape,isV2GenericPointInitialEffectShape,isV2GenericOrderedNoEffectShape,isV2GenericOrderedInitialEffectShape} from './response-policy-v2-generic-shape';

// Without a fenced rule projection, an occurrence-bearing rule leaf may need a later predicate point.
export function needsPredicateOwner(policy:ResponsePolicyV1){
 const rules=new Set(policy.selectors.filter(value=>value.kind==='rule').map(value=>value.id));
 const needs=(condition:ResponseConditionNode):boolean=>{
  if(condition.kind==='all'||condition.kind==='any'||condition.kind==='sequence')return condition.children.some(needs);
  if(condition.kind==='occurrence')return rules.has(condition.selectorId);
  if(condition.kind==='event_delay')return rules.has(condition.firstSelectorId)||rules.has(condition.secondSelectorId);
  if(condition.kind==='corroboration')return condition.selectorIds.some(id=>rules.has(id));
  return false;
 };return policy.stages.some(stage=>needs(stage.condition.kind==='expression'?stage.condition.root:stage.condition));
}

/** Share the actual I4_CONFIGURED_PATH_QUALIFIED module gate; request payloads cannot qualify runtime. */
export class ResponsePolicyRuntimeAdmission {
  constructor(private readonly connection:Connection,private readonly configuredPathQualified:boolean,
    private readonly sources?:Pick<ResponsePolicySourceOwner,'allows'>,private readonly staffPathQualified=false,private readonly ledgerSources?:PolicyLedgerSourceScope,private readonly resolutionCapability?:ResolutionExecutionCapability,private readonly predicateReady:()=>boolean=()=>false,
    private readonly v2NativeCapability:()=>unknown=()=>null,private readonly v2GenericCapability:()=>unknown=()=>null,
    private readonly v2GenericEffectsCapability:()=>unknown=()=>null,private readonly v2GenericOrderedCapability:()=>unknown=()=>null,private readonly producerTime?:GenericProducerTimeOwner){}
  usesConnection(connection:Connection){return this.connection===connection;}
  async current(tenantId:string,policy?:ResponsePolicyV1,tx?:PolicyTransaction,allowedCameraIds?:ReadonlySet<string>):Promise<boolean>{
    return this.currentCut(tenantId,policy,tx,allowedCameraIds);
  }
  async currentV2(tenantId:string,policy:ResponsePolicyV2,tx?:PolicyTransaction,allowedCameraIds?:ReadonlySet<string>):Promise<boolean>{
    if(isV2GenericOrderedNoEffectShape(policy)||isV2GenericOrderedInitialEffectShape(policy))return isV2GenericOrdered(this.v2GenericOrderedCapability(),this.connection)&&
      (!isV2GenericOrderedInitialEffectShape(policy)||this.staffPathQualified===true&&isV2GenericInitialEffects(this.v2GenericEffectsCapability(),this.connection))&&
      policy.tenantId===tenantId&&policy.location.kind==='camera'&&!!this.producerTime&&!!allowedCameraIds&&policy.selectors.every(selector=>selector.registryIds.every(id=>allowedCameraIds.has(id)))&&
      await this.producerTime.hasEnabledForCamera(tenantId,policy.location.id,tx?.session)&&await this.currentCut(tenantId,undefined,tx,allowedCameraIds);
    if(isV2GenericPointInitialEffectShape(policy))return this.staffPathQualified===true&&isV2GenericInitialEffects(this.v2GenericEffectsCapability(),this.connection)&&
      policy.tenantId===tenantId&&!!allowedCameraIds&&policy.selectors.every(selector=>selector.registryIds.every(id=>allowedCameraIds.has(id)))&&
      await this.currentCut(tenantId,undefined,tx,allowedCameraIds);
    if(isV2GenericPointNoEffectShape(policy))return isV2GenericPoint(this.v2GenericCapability(),this.connection)&&policy.tenantId===tenantId&&
      !!allowedCameraIds&&policy.selectors.every(selector=>selector.registryIds.every(id=>allowedCameraIds.has(id)))&&
      await this.currentCut(tenantId,undefined,tx,allowedCameraIds);
    if(!isV2NativeOccurrence(this.v2NativeCapability(),this.connection)||policy.tenantId!==tenantId||!isV2NativeNoEffectShape(policy)||
      !allowedCameraIds||policy.selectors[0].registryIds.some(id=>!allowedCameraIds.has(id)))return false;
    return this.currentCut(tenantId,undefined,tx,allowedCameraIds);
  }
  async currentForStaffHandoff(tenantId:string,policy:ResponsePolicyV1,tx:PolicyTransaction,allowedCameraIds:ReadonlySet<string>):Promise<boolean>{
    if(this.staffPathQualified!==true||!policy.followUp||!tx.session?.inTransaction())return false;
    return this.currentCut(tenantId,policy,tx,allowedCameraIds);
  }
  /** Internal handoff only; public V2 publication remains constrained by currentV2. */
  async currentForGenericStaffHandoff(tenantId:string,policy:ResponsePolicyV2,tx:PolicyTransaction,allowedCameraIds:ReadonlySet<string>):Promise<boolean>{
    if(this.staffPathQualified!==true||!(isV2GenericPointInitialEffectShape(policy)||isV2GenericOrderedInitialEffectShape(policy)&&isV2GenericOrdered(this.v2GenericOrderedCapability(),this.connection))||policy.tenantId!==tenantId||!tx.session?.inTransaction()||
      !isV2GenericInitialEffects(this.v2GenericEffectsCapability(),this.connection)||policy.selectors.some(selector=>selector.kind!=='alert_type'||selector.registryIds.some(id=>!allowedCameraIds.has(id))))return false;
    return this.currentCut(tenantId,undefined,tx,allowedCameraIds);
  }
  private async currentCut(tenantId:string,policy:ResponsePolicyV1|undefined,tx:PolicyTransaction|undefined,allowedCameraIds:ReadonlySet<string>|undefined):Promise<boolean>{
    if(this.configuredPathQualified!==true||policy&&needsPredicateOwner(policy)&&!this.predicateReady())return false;
    // A qualified staff bridge still requires the same tenant SOURCE and scope fences.
    if(policy?.followUp&&this.staffPathQualified!==true||policy?.notifications&&policy.notifications.mode!=='disabled'&&policy.notifications.occasions.includes('resolution')&&!isResolutionExecutionCapability(this.resolutionCapability))return false;
    try{
      const rows=this.connection.model<ResponsePolicyRecord<unknown>>(RESPONSE_POLICY_MODEL),scope={tenantId,policyId:sourceControlPolicyId(tenantId)};
      if(tx){if(!tx.session?.inTransaction()||Reflect.get(tx.session,'client')!==this.connection.getClient())return false;
        await touchActiveAlertsTenant(this.connection,tx.session,tenantId);}
      const row=await rows.findOne({...scope,kind:SOURCE_CONTROL_KIND,key:'head'}).session(tx?.session??null).lean().exec();
      const parsed=SourceControlSchema.safeParse(row?.data);if(!parsed.success||!row)return false;const control=parsed.data;
      const drainRow=await rows.findOne({...scope,kind:SOURCE_DRAIN_KIND,key:control.prepareId}).session(tx?.session??null).lean().exec();
      const drain=SourceDrainReceiptSchema.safeParse(drainRow?.data);if(!drain.success||drain.data.tenantId!==tenantId||drain.data.prepareId!==control.prepareId||
        drain.data.writerGeneration!==control.writerGeneration||drain.data.throughJournalRevision!==control.throughJournalRevision||ruleEpisodeHash(drain.data)!==control.drainReceiptHash)return false;
      const workspace=await this.connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name).findOne({tenantId}).session(tx?.session??null).lean().exec();
      if(!workspace||workspace.i4EverAdmitted!==true)return false;assertWorkspaceActive(workspace);
      if(tx){const touched=await rows.updateOne({_id:row._id,data:row.data},{$inc:{fence:1}},{session:tx.session});if(touched.matchedCount!==1)return false;}
      if(policy){if(policy.tenantId!==tenantId)return false;
        const ids=allowedCameraIds??new Set(policy.selectors.flatMap(selector=>selector.registryIds));
        if(policy.selectors.some(selector=>selector.kind==='ledger_overdue')&&(!this.ledgerSources||!await this.ledgerSources.allows(policy,ids,true)))return false;
        if(policy.selectors.some(selector=>selector.kind==='external_alert')&&(!this.sources||!await this.sources.allows(policy,ids,true,tx)))return false;}
      return true;
    }catch{return false;}
  }
}
