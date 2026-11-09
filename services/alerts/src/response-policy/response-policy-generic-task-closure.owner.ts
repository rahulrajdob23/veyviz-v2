import type {ClientSession,Connection} from 'mongoose';
import {GenericLedgerFactSchema} from '@veyviz/contracts/dist/generic-ledger-fact-v1';
import {ResponsePolicyV2Schema} from '@veyviz/contracts/dist/response-policy-v2';
import {touchActiveAlertsTenant} from '../notification-decisions/alerts-tenant-fence';
import {MongoResponsePolicyStore,RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from './response-policy.store';
import {policyHash,policyWithdrawalCutoff,type CaseState,type Head} from './response-policy.contract';
import {readGenericStaffAnchor} from './response-policy-generic-staff-anchor';
import {ResponsePolicyResultProjection} from './response-policy-result-projection';
import {GenericCameraScopeProjection} from './response-policy-v2-generic-camera-authority';
import {z} from 'zod';

const closureRequest=z.object({version:z.literal(1),tenantId:z.string().trim().min(1).max(200),factId:z.string().trim().min(1).max(200)}).strict();

/** Closes only the pinned case of an accepted verify for its original generic task cycle. */
export class ResponsePolicyGenericTaskClosureOwner {
  private readonly store:MongoResponsePolicyStore;private readonly projection:ResponsePolicyResultProjection;private readonly camera:GenericCameraScopeProjection;
  constructor(private readonly connection:Connection){this.store=new MongoResponsePolicyStore(connection);this.projection=new ResponsePolicyResultProjection(connection);this.camera=new GenericCameraScopeProjection(connection);}
  usesConnection(connection:Connection){return this.connection===connection;}
  /** Recover the durable obligation from its immutable fact, with current camera authority in the same transaction. */
  async process(raw:unknown){
    const input=closureRequest.parse(raw),session=await this.connection.startSession();
    try{const result=await session.withTransaction(async()=>{
      const scope=`i3-ledger-deadline:${policyHash(input.tenantId)}`;
      const receipt=await this.store.inSession(input.tenantId,scope,session,tx=>tx.get<{body:unknown;bodyHash:string;journalRevision:number}>('i3.generic-ledger-task-transition-receipt',policyHash(input.factId)));
      const parsed=GenericLedgerFactSchema.safeParse(receipt?.body);
      if(!receipt||!parsed.success||parsed.data.tenantId!==input.tenantId||parsed.data.factId!==input.factId||parsed.data.action!=='verify'||
        receipt.bodyHash!==policyHash(parsed.data)||!Number.isSafeInteger(receipt.journalRevision)||receipt.journalRevision<1)throw new Error('generic_task_closure_unavailable');
      await this.camera.useCurrentInSession(session,input.tenantId,parsed.data.registryId,parsed.data.opening.siteId);
      await this.acceptInSession(session,parsed.data);return {completed:session.inTransaction()};
    },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});if(!result?.completed)throw new Error('generic_task_closure_unavailable');}
    finally{await session.endSession();}
  }
  async acceptInSession(session:ClientSession,raw:unknown){
    if(!session.inTransaction()||Reflect.get(session,'client')!==this.connection.getClient())throw new Error('generic_task_closure_unavailable');
    const fact=GenericLedgerFactSchema.parse(raw);if(fact.action!=='verify')return;
    await touchActiveAlertsTenant(this.connection,session,fact.tenantId);
    const rows=await this.connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL).find({tenantId:fact.tenantId,kind:'i3.generic-staff-case-anchor',
      'data.body.opening.sourceActionableId':fact.opening.sourceActionableId}).limit(65).session(session).lean().exec();
    if(!rows.length)throw new Error('generic_task_closure_pending');
    if(rows.length>64)throw new Error('generic_task_closure_capacity');
    for(const row of rows)await this.store.inSession(fact.tenantId,row.policyId,session,async tx=>{
      const caseId=typeof row.data?.caseId==='string'?row.data.caseId:'';if(!caseId)throw new Error('generic_task_closure_unavailable');
      const state=await tx.get<CaseState>('case',caseId);if(!state)throw new Error('generic_task_closure_unavailable');if(state.status!=='active')return;
      const anchor=await readGenericStaffAnchor(tx,state),policy=ResponsePolicyV2Schema.safeParse(await tx.get('revision',String(state.revision))),head=await tx.get<Head>('head','head');
      if(!anchor||policyHash(anchor.body.opening)!==policyHash(fact.opening))throw new Error('generic_task_closure_unavailable');
      if(anchor.state==='pending')throw new Error('generic_staff_assignment_pending');
      if(anchor.outcome.eventId!==fact.eventId)throw new Error('generic_task_closure_unavailable');
      if(!policy.success||!policy.data.followUp?.verificationRequired||!head?.enabled||state.revision<=policyWithdrawalCutoff(head)||
        policy.data.tenantId!==fact.tenantId||policy.data.policyId!==row.policyId||policy.data.revision!==state.revision||
        anchor.outcome.taskCycleId!==fact.taskTransition.taskCycleId||anchor.outcome.version>=fact.taskVersion||
        !('sourceKind' in anchor.body.opening)||policyHash(anchor.body.opening)!==policyHash(fact.opening))return;
      if(policy.data.notifications?.mode!=='disabled'&&policy.data.notifications?.occasions.includes('resolution'))throw new Error('generic_resolution_delivery_unavailable');
      const scope=`i3-ledger-deadline:${policyHash(fact.tenantId)}`;
      const currentFact=await this.store.inSession(fact.tenantId,scope,session,async facts=>{
        const key=policyHash(fact.eventId),current=await facts.get<{factId:string;bodyHash:string;taskVersion:number}>('i3.generic-ledger-task-transition-head',key);
        const receipt=await facts.get<{body:unknown;bodyHash:string;journalRevision:number}>('i3.generic-ledger-task-transition-receipt',policyHash(fact.factId));
        if(!current||!Number.isSafeInteger(current.taskVersion)||current.taskVersion<1||typeof current.factId!=='string'||!current.factId||
          typeof current.bodyHash!=='string'||!/^[a-f0-9]{64}$/.test(current.bodyHash)||!receipt||receipt.bodyHash!==policyHash(fact)||policyHash(receipt.body)!==receipt.bodyHash||
          !Number.isSafeInteger(receipt.journalRevision)||receipt.journalRevision<1)throw new Error('generic_task_closure_unavailable');
        // A later committed transition keeps this fact historical; it must never close the newer task state.
        if(current.taskVersion>fact.taskVersion)return false;
        if(current.factId!==fact.factId||current.bodyHash!==receipt.bodyHash||current.taskVersion!==fact.taskVersion)throw new Error('generic_task_closure_unavailable');
        const fenced=await this.connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL).updateOne({tenantId:fact.tenantId,policyId:scope,
          kind:'i3.generic-ledger-task-transition-head',key,data:current},{$inc:{fence:1}},{session});
        if(fenced.matchedCount!==1)throw new Error('generic_task_closure_unavailable');return true;
      });
      if(!currentFact)return;
      const after={...state,status:'closed' as const,closedAt:fact.occurredAt,updatedAt:Math.max(Date.now(),fact.occurredAt,state.updatedAt),
        acknowledged:true,dueAt:undefined,timerGeneration:state.timerGeneration+1,version:state.version+1};
      await tx.put('case',state.id,after);await this.projection.recordV2TaskClosure(tx,policy.data,after);
      await tx.append('ledger-case-closure',policyHash([state.id,fact.factId]),{version:1,caseId:state.id,decisionId:anchor.firstDecisionId,
        factId:fact.factId,bodyHash:policyHash(fact),taskCycleId:fact.taskTransition.taskCycleId,beforeHash:policyHash(state),afterHash:policyHash(after)});
    });
  }
}
