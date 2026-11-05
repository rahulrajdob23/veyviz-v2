import {touchActiveAlertsTenant} from '../notification-decisions/alerts-tenant-fence';
import type {ClientSession,Connection} from 'mongoose';
import {LedgerFactSchema} from '../services/alerts-ledger-facts.service';
import {MongoResponsePolicyStore,RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from './response-policy.store';
import {ResponsePolicyResultProjection} from './response-policy-result-projection';
import {ResponsePolicyTaskVerificationOwner} from './response-policy-task-verification.owner';
import {isResolutionExecutionCapability,type ResolutionExecutionCapability} from '../notification-decisions/policy-resolution-capability';
import {ResponsePolicyV1Schema,policyHash,policyWithdrawalCutoff,type ActionableFact,type CaseState,type Head} from './response-policy.contract';

/** Joins a real accepted Ledger verify to its assigned response case in the receiver transaction. */
export class ResponsePolicyTaskClosureOwner{
 private readonly store:MongoResponsePolicyStore;private readonly verify:ResponsePolicyTaskVerificationOwner;private readonly projection:ResponsePolicyResultProjection;
 constructor(private readonly connection:Connection,private readonly capability:ResolutionExecutionCapability){
  this.store=new MongoResponsePolicyStore(connection);this.verify=new ResponsePolicyTaskVerificationOwner(connection);this.projection=new ResponsePolicyResultProjection(connection);
 }
 async resume(tenantId:string,factId:string,bodyHash:string){
  const session=await this.connection.startSession();try{await session.withTransaction(async()=>{
   await touchActiveAlertsTenant(this.connection,session,tenantId);
   const scope=`i3-ledger-deadline:${policyHash(tenantId)}`;
   await this.store.inSession(tenantId,scope,session,async tx=>{
    const receipt=await tx.get<{body:unknown;bodyHash:string}>('i3.ledger-task-transition-receipt',policyHash(factId));
    if(!receipt||receipt.bodyHash!==bodyHash||policyHash(receipt.body)!==bodyHash)throw new Error('response_policy_task_receipt_unavailable');
    await this.acceptInSession(session,receipt.body);
   });
  },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});}finally{await session.endSession();}
 }
 async acceptInSession(session:ClientSession,raw:unknown){
  if(!session.inTransaction()||!isResolutionExecutionCapability(this.capability))throw new Error('response_policy_resolution_execution_unavailable');
  const fact=LedgerFactSchema.parse(raw);await touchActiveAlertsTenant(this.connection,session,fact.tenantId);if(fact.action!=='verify'||!fact.taskTransition)return;
  const rows=await this.connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL).find({tenantId:fact.tenantId,kind:'staff-follow-up-attempt',
    'data.event.incidentId':fact.incidentId,'data.event.registryId':fact.registryId??fact.cameraId,'data.event.openingAlertId':fact.opening.openingAlertId,
    'data.event.sourceEventId':fact.opening.sourceEventId}).limit(65).session(session).lean().exec();
  if(rows.length>64)throw new Error('response_policy_task_verification_capacity');
  for(const row of rows){await this.store.inSession(fact.tenantId,row.policyId,session,async tx=>{
    const attempt=await tx.get<{event:{caseId:string;decisionId:string}}>('staff-follow-up-attempt',row.key);if(!attempt?.event?.caseId||attempt.event.decisionId!==row.key)return;
    const state=await tx.get<CaseState>('case',attempt.event.caseId);if(!state||state.status!=='active')return;
    const policy=ResponsePolicyV1Schema.safeParse(await tx.get('revision',String(state.revision))),head=await tx.get<Head>('head','head');
    const now=Date.now();if(!policy.success||!policy.data.followUp?.verificationRequired||!head?.enabled||state.revision<=policyWithdrawalCutoff(head)||
      now<fact.occurredAt||now-fact.occurredAt>policy.data.allowedLatenessMs||now<policy.data.effectiveFrom||policy.data.effectiveUntil!==undefined&&now>=policy.data.effectiveUntil)return;
    const assignment=await tx.get('staff-follow-up-receipt',row.key);if(!assignment)throw new Error('response_policy_task_assignment_pending');
    const proof=await this.verify.currentInSession(tx,policy.data,state,row.key);if(!proof||proof.factId!==fact.factId)return;
    const before=structuredClone(state),after={...state,status:'closed' as const,closedAt:proof.verifiedAt,updatedAt:Math.max(Date.now(),proof.verifiedAt,state.updatedAt),
      acknowledged:true,dueAt:undefined,timerGeneration:state.timerGeneration+1,version:state.version+1};
    await tx.put('case',state.id,after);await tx.append('i4.ledger-closure-evidence',proof.factId,proof);
    const actionables:ActionableFact[]=[];if(policy.data.notifications?.mode!=='disabled'&&policy.data.notifications?.occasions.includes('resolution'))
      actionables.push(await this.capability.captureLedgerInSession(tx,policy.data,before,after,proof.factId,proof));
    await this.projection.record(tx,policy.data,after,actionables);
    await tx.append('ledger-case-closure',policyHash([state.id,proof.factId]),{version:1,caseId:state.id,decisionId:row.key,proof,beforeHash:policyHash(before),afterHash:policyHash(after)});
  });}
 }
}
