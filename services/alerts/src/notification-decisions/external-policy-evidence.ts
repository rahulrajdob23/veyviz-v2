import type {Connection,ClientSession,Model} from 'mongoose';
import {isTestReplay} from '@veyviz/shared/dist/domain/operator-presentation';
import {AlertEntity} from '../models/alert.model';
import {AlertsIncidentJournalEntity} from '../models/alerts-incident-journal.model';
import {RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {ResponsePolicyV1Schema,policyHash,ref,type Head,type PolicyTransaction,type ResponsePolicyV1,type VerifiedInput} from '../response-policy/response-policy.contract';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {SourceActionableV1Schema,actionableReference,type SourceActionableReference,type SourceActionableFact} from './notification-decisions.contract';
import {SOURCE_FACT_KIND,sourceControlPolicyId,SourceFactRecordSchema} from './source-owner/notification-source-owner.contract';
import type {MongoNotificationSourceOwner} from './source-owner/notification-source-owner';
import {ExternalPolicyEvidenceOwner,type ExternalOwnerCapability,type ExternalOwnerRequest} from './external-policy-evidence-owner';

export type RetainedExternalSource={eventId:string;incidentId:string;registryId:string;typeKey:string;severity:string;
  sourceRevision:number;sourceTs:number;receivedAt?:number};
type Held={status:'held';reason:string;source?:RetainedExternalSource};
type Prepared={status:'verified';input:VerifiedInput;source:RetainedExternalSource};
type Lease={policy:ResponsePolicyV1;request:ExternalOwnerRequest;capability:ExternalOwnerCapability;inputHash:string};
type SourceSnapshot={fact:SourceActionableFact;reference:SourceActionableReference;source:RetainedExternalSource;snapshotHash:string;groupOnly:boolean};

/** Alerts-owned bridge only. SOURCE completion proves original persistence, not an external detector/health clock. */
export class ExternalPolicyFactAdapter {
  private readonly records:Model<ResponsePolicyRecord<unknown>>;
  private readonly alerts:Model<AlertEntity>;
  private readonly journal:Model<AlertsIncidentJournalEntity>;
  private readonly issued=new WeakMap<VerifiedInput,Lease>();
  constructor(private readonly connection:Connection,
    private readonly sources:Pick<MongoNotificationSourceOwner,'current'|'readCurrentInSession'>,
    private readonly owner:ExternalPolicyEvidenceOwner,private readonly clock:()=>number=Date.now){
    this.records=connection.model<ResponsePolicyRecord<unknown>>(RESPONSE_POLICY_MODEL);this.alerts=connection.model<AlertEntity>(AlertEntity.name);this.journal=connection.model<AlertsIncidentJournalEntity>(AlertsIncidentJournalEntity.name);
  }
  private async snapshot(tenantId:string,reference:string,session?:ClientSession):Promise<SourceSnapshot|null>{
    const row=await this.records.findOne({tenantId,policyId:sourceControlPolicyId(tenantId),kind:SOURCE_FACT_KIND,key:reference})
      .session(session??null).lean().exec();
    const retained=SourceFactRecordSchema.safeParse(row?.data);if(!retained.success||retained.data.fact.edge!=='exact_type')return null;
    const fact=retained.data.fact,sourceReference=actionableReference(fact);
    if(sourceReference.kind!=='source_actionable')return null;
    const current=SourceActionableV1Schema.safeParse(session?await this.sources.readCurrentInSession(session,sourceReference):await this.sources.current(sourceReference,this.clock()));
    if(!current.success||ruleEpisodeHash(current.data)!==retained.data.factHash)return null;
    const identity={tenantId,id:fact.eventId,incidentId:fact.incidentId,cameraId:fact.registryId,incidentJournalRevision:fact.sourceRevision,
      type:fact.typeKey,severity:fact.severity,ts:fact.occurredAt};
    const alert=await this.alerts.findOne(identity).session(session??null).lean().exec();
    const journal=await this.journal.findOne({tenantId,sourceEventId:fact.eventId,incidentId:fact.incidentId,cameraId:fact.registryId,
      revision:fact.sourceRevision,type:fact.typeKey,severity:fact.severity,occurredAt:fact.occurredAt}).session(session??null).lean().exec();
    if(!alert||!journal||isTestReplay(alert))return null;
    const source:RetainedExternalSource={eventId:fact.eventId,incidentId:fact.incidentId,registryId:fact.registryId,typeKey:fact.typeKey,
      severity:fact.severity,sourceRevision:fact.sourceRevision,sourceTs:alert.ts,...(alert.receivedAt===undefined?{}:{receivedAt:alert.receivedAt})};
    return {fact,reference:sourceReference,source,snapshotHash:policyHash([source,alert.payload,alert.testReplay,alert.alertTags,journal]),
      groupOnly:!!alert.payload&&typeof alert.payload==='object'&&Object.prototype.hasOwnProperty.call(alert.payload,'camerasOffline')};
  }
  async inspect(reference:string,rawPolicy:ResponsePolicyV1):Promise<Held|Prepared>{
    const policy=ResponsePolicyV1Schema.safeParse(rawPolicy);if(!policy.success||!ref.safeParse(reference).success)return {status:'held',reason:'external_scope_unavailable'};
    try{
      const row=await this.records.findOne({tenantId:policy.data.tenantId,policyId:sourceControlPolicyId(policy.data.tenantId),kind:SOURCE_FACT_KIND,key:reference}).lean().exec();
      const candidate=SourceFactRecordSchema.safeParse(row?.data);
      if(candidate.success&&candidate.data.fact.origin){if(!policy.data.selectors.some(selector=>selector.kind==='external_alert'&&selector.registryIds.includes(candidate.data.fact.registryId)))return {status:'held',reason:'external_scope_unavailable'};const sourceRef=actionableReference(candidate.data.fact);
        if(sourceRef.kind!=='source_actionable'||!await this.sources.current(sourceRef,this.clock()))return {status:'held',reason:'external_source_unavailable'};
        return {status:'held',reason:'external_source_time_unavailable'};}
      const retained=await this.snapshot(policy.data.tenantId,reference);if(!retained)return {status:'held',reason:'external_source_unavailable'};
      const source=retained.source,selectors=policy.data.selectors.filter(selector=>selector.kind==='external_alert'&&selector.registryIds.includes(source.registryId));
      if(!selectors.length)return {status:'held',reason:'external_scope_unavailable'};
      if(retained.groupOnly)return {status:'held',reason:'group_health_does_not_prove_members',source};
      const now=this.clock();if(!Number.isSafeInteger(source.sourceTs)||source.sourceTs>now||source.receivedAt===undefined||
        !Number.isSafeInteger(source.receivedAt)||source.receivedAt>now||source.receivedAt<source.sourceTs)return {status:'held',reason:'external_source_time_unavailable',source};
      const request:ExternalOwnerRequest={source:retained.reference,sourceSnapshotHash:retained.snapshotHash,policy:policy.data};
      const capability=await this.owner.prepare(request),evidence=capability?this.owner.inspect(capability):null;
      if(!capability||!evidence)return {status:'held',reason:'external_owner_proof_unavailable',source};
      const input=evidence.input,fact=input.fact,times=evidence.observation,classification=evidence.classification;
      if(fact.kind!=='external_alert'||fact.simulation||!fact.clockVerified||fact.status==='unknown'||!fact.qualifiedAtOpen||input.validUntil<=now||
        fact.tenantId!==policy.data.tenantId||fact.registryId!==source.registryId||fact.incidentId!==source.incidentId||fact.sourceId!==classification.sourceId||
        fact.originalSeverity!==source.severity||fact.sourceRevision!==String(source.sourceRevision)||fact.location.revision!==policy.data.location.revision||
        policyHash(fact.location)!==policyHash(policy.data.location)||fact.clockErrorMs>policy.data.maxClockErrorMs||
        classification.typeKey!==source.typeKey||classification.registryId!==fact.registryId||classification.domainClass!==fact.domainClass||
        !selectors.some(selector=>selector.sourceId===classification.sourceId&&selector.domainClass===classification.domainClass)||policyHash(classification.location)!==policyHash(policy.data.location)||
        times.sourceTs!==source.sourceTs||times.receivedAt!==source.receivedAt||
        fact.firstSeenAt<times.onsetLowerAt||fact.firstSeenAt>times.onsetUpperAt||fact.occurredAt<times.confirmedLowerAt||fact.occurredAt>times.confirmedUpperAt||
        fact.clockErrorMs<Math.max(fact.firstSeenAt-times.onsetLowerAt,times.onsetUpperAt-fact.firstSeenAt,
          fact.occurredAt-times.confirmedLowerAt,times.confirmedUpperAt-fact.occurredAt)||fact.occurredAt>now||
        now-fact.occurredAt>Math.min(policy.data.freshnessMs,policy.data.allowedLatenessMs)||now-fact.firstSeenAt>policy.data.windowMs)
        return {status:'held',reason:'external_owner_proof_incompatible',source};
      this.issued.set(input,{policy:structuredClone(policy.data),request,capability,inputHash:policyHash(input)});return {status:'verified',input,source};
    }catch{return {status:'held',reason:'external_source_unavailable'};}
  }
  async verifyExternal(reference:string,policy:ResponsePolicyV1){const result=await this.inspect(reference,policy);return result.status==='verified'?result.input:null;}
  async assertCurrent(tx:PolicyTransaction,input:VerifiedInput){
    const lease=this.issued.get(input),session=tx.session;
    if(!lease||!session?.inTransaction()||Reflect.get(session,'client')!==this.connection.getClient()||lease.inputHash!==policyHash(input)||input.validUntil<=this.clock())return false;
    try{
      const head=await tx.get<Head>('head','head'),policy=await tx.get<unknown>('revision',String(lease.policy.revision));
      if(!head?.enabled||(head.withdrawnThroughRevision??0)>=lease.policy.revision||policyHash(policy)!==policyHash(lease.policy))return false;
      const retained=await this.snapshot(lease.policy.tenantId,lease.request.source.id,session);
      if(!retained||retained.groupOnly||retained.snapshotHash!==lease.request.sourceSnapshotHash)return false;
      const current=await this.owner.currentInSession(tx,lease.capability,lease.request);
      return !!current&&policyHash(current.input)===lease.inputHash;
    }catch{return false;}
  }
}
