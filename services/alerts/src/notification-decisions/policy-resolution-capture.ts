import {ResponsePolicyTaskVerificationOwner} from '../response-policy/response-policy-task-verification.owner';
import {ServiceUnavailableException} from '@nestjs/common';
import type {Connection} from 'mongoose';
import {policyHash,policyWithdrawalCutoff,type CaseState,type Head,type PolicyTransaction,type ResponsePolicyV1} from '../response-policy/response-policy.contract';
import {ActionableFactSchema,TriggerSchema,type NotificationTransaction} from './notification-decisions.contract';
import {MongoNotificationDecisionStore} from './notification-decisions.store';
import {NotificationDecisionsService} from './notification-decisions.service';
import {humanResolutionRecord,resolutionFromHumanClosure,resolutionFromAutomaticClosure,resolutionFromLedgerClosure} from './policy-resolution-proof';
import {PolicyProgressIdentitySchema,ResolutionProgressEdgeSchema} from './configured-policy-progress';
import {SOURCE_COMPLETION_KIND,SourceProducerCompletionSchema,sourceControlPolicyId} from './source-owner/notification-source-owner.contract';
import {RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import type {MongoNotificationSourceOwner} from './source-owner/notification-source-owner';
const unavailable=()=>new ServiceUnavailableException('policy_resolution_capture_unavailable');
const rank:Record<string,number>={low:1,medium:2,high:3,critical:4};
/** Writes only from the actual human closure transaction; publication is held until the dispatch authority is mounted. */
export class PolicyResolutionCapture {
 private readonly decisions:MongoNotificationDecisionStore;
 constructor(private readonly connection:Connection,private readonly sources:Pick<MongoNotificationSourceOwner,'readCurrentInSession'>){this.decisions=new MongoNotificationDecisionStore(connection);}
 async currentInSession(tx:PolicyTransaction,fact:import('../response-policy/response-policy.contract').ActionableFact){return resolutionCurrentInSession(tx,fact,this.connection);}
 async capture(tx:PolicyTransaction,policy:ResponsePolicyV1,before:CaseState,after:CaseState,commandId:string,audit:unknown){return this.captureClosure(tx,policy,before,after,commandId,audit,'human');}
 async captureLedger(tx:PolicyTransaction,policy:ResponsePolicyV1,before:CaseState,after:CaseState,factId:string,proof:unknown){return this.captureClosure(tx,policy,before,after,factId,proof,'ledger');}
 async captureAutomatic(tx:PolicyTransaction,policy:ResponsePolicyV1,before:CaseState,after:CaseState,traceId:string,trace:unknown){return this.captureClosure(tx,policy,before,after,traceId,trace,'automatic');}
 private async captureClosure(tx:PolicyTransaction,policy:ResponsePolicyV1,before:CaseState,after:CaseState,commandId:string,audit:unknown,kind:'human'|'automatic'|'ledger'){
  const session=tx.session;if(!session?.inTransaction()||policy.followUp?.verificationRequired&&kind!=='ledger')throw unavailable();
  const head=await tx.get<Head>('head','head'),saved=await tx.get<CaseState>('case',after.id),savedAudit=await tx.get(kind==='human'?'human-audit':kind==='automatic'?'trace':'i4.ledger-closure-evidence',commandId);
  if(!head?.enabled||after.revision<=policyWithdrawalCutoff(head)||policy.tenantId!==after.tenantId||policy.policyId!==after.policyId||policy.revision!==after.revision||
    policyHash(await tx.get('revision',String(after.revision)))!==policyHash(policy)||policyHash(saved)!==policyHash(after)||policyHash(savedAudit)!==policyHash(audit))throw unavailable();
  const stages=policy.stages.filter(stage=>!!before.stages[stage.id]).sort((a,b)=>(rank[b.severity]??0)-(rank[a.severity]??0)||
    before.stages[b.id].at-before.stages[a.id].at||a.id.localeCompare(b.id));
  const selected=kind==='ledger'?stages.find(stage=>`response-occurrence:${policyHash([after.id,stage.id,null])}`===Reflect.get(audit as object,'decisionId')):stages[0];if(!selected)throw unavailable();
  const parentId=`response-occurrence:${policyHash([after.id,selected.id,null])}`;
  const parent=ActionableFactSchema.safeParse(await tx.get('actionable',parentId));if(!parent.success)throw unavailable();
  const origin=await tx.get<any>('i4.policy-actionable-origin',parentId),identity=PolicyProgressIdentitySchema.safeParse(origin?.identity);
  if(!identity.success||identity.data.tenantId!==after.tenantId||identity.data.policyId!==after.policyId||origin?.parentId!==parentId||origin.parentHash!==policyHash(parent.data))throw unavailable();
  const row=await this.connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL).findOne({tenantId:after.tenantId,policyId:sourceControlPolicyId(after.tenantId),
    kind:SOURCE_COMPLETION_KIND,key:identity.data.causalActionId}).session(session).lean().exec();
  const completion=SourceProducerCompletionSchema.safeParse(row?.data);
  if(!completion.success||policyHash(completion.data)!==origin.sourceCompletionHash||completion.data.tenantId!==after.tenantId||completion.data.causalActionId!==identity.data.causalActionId)throw unavailable();
  for(const ref of completion.data.references){if(ref.kind!=='source_actionable'||ref.tenantId!==after.tenantId||!parent.data.registryIds.includes(ref.registryId)||!await this.sources.readCurrentInSession(session,ref))throw unavailable();}
  let caseSets:{beforeCaseSetHash:string;afterCaseSetHash:string}|undefined;
  if(kind!=='automatic'){
    const cases=await this.connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL).find({tenantId:after.tenantId,kind:'case'})
      .sort({policyId:1,key:1}).limit(1001).session(session).lean().exec();
    const matching=cases.filter(row=>row.policyId===after.policyId&&row.key===after.id);
    if(cases.length>1000||matching.length!==1||policyHash(matching[0].data)!==policyHash(after))throw unavailable();
    const afterRows=cases.map(row=>[row.policyId,row.key,row.data]),beforeRows=cases.map(row=>[row.policyId,row.key,row.policyId===after.policyId&&row.key===after.id?before:row.data]);
    caseSets={beforeCaseSetHash:policyHash(beforeRows),afterCaseSetHash:policyHash(afterRows)};
  }
  const lineage={sourceCausalActionId:identity.data.causalActionId,originHash:policyHash(origin),sourceCompletionHash:policyHash(completion.data),...caseSets};
  const record=humanResolutionRecord(before,after,audit,lineage),fact=kind==='human'?resolutionFromHumanClosure(before,after,parent.data,commandId,audit,lineage):kind==='automatic'?resolutionFromAutomaticClosure(policy,before,after,parent.data,commandId,audit,lineage):resolutionFromLedgerClosure(before,after,parent.data,audit,lineage);if(!fact)throw unavailable();
  await tx.append('i4.resolution-closure',fact.id,record);await tx.append('actionable',fact.id,fact);
  if(caseSets){
    const body={version:1 as const,tenantId:after.tenantId,policyId:after.policyId,policyRevision:after.revision,caseId:after.id,
      identity:identity.data,resolutionId:fact.id,resolutionHash:policyHash(fact),closureHash:policyHash(record),parentId:parent.data.id,parentHash:policyHash(parent.data),
      originHash:policyHash(origin),sourceCompletionHash:policyHash(completion.data),beforeVersion:before.version,afterVersion:after.version,
      beforeCaseHash:policyHash(before),afterCaseHash:policyHash(after),...caseSets};
    await tx.append('i4.resolution-progress-edge',fact.id,ResolutionProgressEdgeSchema.parse({...body,edgeHash:policyHash(body)}));
  }
  const transitionId=`policy-resolution:${policyHash([fact.tenantId,fact.id])}`;
  const trigger=TriggerSchema.parse({version:1,tenantId:fact.tenantId,causalActionId:transitionId,kind:'scheduled_transition',transitionId,registryIds:fact.registryIds});
  const authority={assertTriggerInSession:async(actual:NotificationTransaction,checked:unknown,triggered:unknown)=>actual.session===session&&policyHash(checked)===policyHash(fact)&&policyHash(triggered)===policyHash(trigger),
    assertCutInSession:async()=>false,current:async()=>null};
  await new NotificationDecisionsService(this.decisions,authority).captureInSession(session,fact,trigger);return fact;
 }
}

/** Same-session proof check for routing, cut reconstruction and provider begin. */
export async function resolutionCurrentInSession(tx:PolicyTransaction,fact:import('../response-policy/response-policy.contract').ActionableFact,connection?:Connection){
 if(!tx.session?.inTransaction()||fact.kind!=='resolution'||!fact.resolution)return false;
 const head=await tx.get<Head>('head','head'),state=await tx.get<CaseState>('case',fact.caseId),stored=await tx.get<any>('i4.resolution-closure',fact.id);
 const parent=ActionableFactSchema.safeParse(await tx.get('actionable',fact.resolution.parentActionableId));
 const origin=await tx.get<any>('i4.policy-actionable-origin',fact.resolution.parentActionableId);
 const audit=await tx.get<any>(fact.resolution.closureKind==='human'?'human-audit':fact.resolution.closureKind==='automatic'?'trace':'i4.ledger-closure-evidence',fact.resolution.closureId),command=fact.resolution.closureKind==='human'?await tx.get<{hash:string;version:number}>('command',fact.resolution.closureId):null;
 const policy=await tx.get<ResponsePolicyV1>('revision',String(fact.policyRevision));
 if(!head?.enabled||fact.policyRevision<=policyWithdrawalCutoff(head)||!state||!parent.success||!stored||stored.version!==1||
   stored.tenantId!==fact.tenantId||stored.policyId!==fact.policyId||stored.caseId!==fact.caseId||
   !origin||policyHash(origin)!==stored.originHash||origin.identity?.causalActionId!==stored.sourceCausalActionId||origin.sourceCompletionHash!==stored.sourceCompletionHash||
   policyHash(state)!==fact.resolution.resultCaseHash||policyHash(state)!==stored.resultCaseHash||policyHash(stored.before)!==stored.beforeCaseHash||
   fact.resolution.closureKind==='human'&&(!command||command.version!==fact.resolution.caseVersion||command.hash!==policyHash([fact.caseId,audit?.actorRef,'resolve',fact.resolution.beforeCaseVersion]))||
   policyHash(stored)!==fact.resolution.closureHash||policyHash(audit)!==policyHash(stored.audit)||
   policyHash(parent.data)!==fact.resolution.parentActionableHash||policyHash(await tx.get('actionable',fact.id))!==policyHash(fact))return false;
 const beforeSet=stored.beforeCaseSetHash,afterSet=stored.afterCaseSetHash;
 if((beforeSet===undefined)!==(afterSet===undefined)||beforeSet!==undefined&&(typeof beforeSet!=='string'||typeof afterSet!=='string'||! /^[a-f0-9]{64}$/.test(beforeSet)||! /^[a-f0-9]{64}$/.test(afterSet)))return false;
 const lineage={sourceCausalActionId:stored.sourceCausalActionId,originHash:stored.originHash,sourceCompletionHash:stored.sourceCompletionHash,
   ...(beforeSet===undefined?{}:{beforeCaseSetHash:beforeSet,afterCaseSetHash:afterSet})};
 if(fact.resolution.closureKind==='ledger'){if(!connection||!policy)return false;const current=await new ResponsePolicyTaskVerificationOwner(connection).currentInSession(tx,policy,stored.before,parent.data.id);
   if(!current||policyHash(current)!==policyHash(audit))return false;}
 const reconstructed=fact.resolution.closureKind==='human'?resolutionFromHumanClosure(stored.before,state,parent.data,fact.resolution.closureId,audit,lineage):
   fact.resolution.closureKind==='ledger'?resolutionFromLedgerClosure(stored.before,state,parent.data,audit,lineage):
   policy?resolutionFromAutomaticClosure(policy,stored.before,state,parent.data,fact.resolution.closureId,audit,lineage):null;
 return !!reconstructed&&policyHash(reconstructed)===policyHash(fact);
}