import type {Connection} from 'mongoose';
import {RuleActionableLedgerOperationV1Schema,ruleActionableOperationHash,type RuleActionableLedgerOperationV1} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import {MongoResponsePolicyStore} from '../response-policy/response-policy.store';
import {ResponsePolicyService} from '../response-policy/response-policy.service';
import {ResponsePolicyV1Schema,locationKey,policyHash,policyWithdrawalCutoff,type CaseState,type Head,type PolicyAuthority,type PolicyStore,type VerifiedInput} from '../response-policy/response-policy.contract';
import {ResponsePolicyResultProjection} from '../response-policy/response-policy-result-projection';
import {NativePolicyRuntimeEvidence} from './native-policy-runtime-evidence';
import {PreparedPolicyOperation} from './prepared-policy-operation';
import {HealthHistoricalAuthority} from './health-historical-authority';
import {LedgerHistoricalAuthority} from './ledger-historical-authority';
const unavailable=()=>new Error('ledger_source_evaluation_unavailable');
/** Ledger arrivals acquire genuine native writer pins before evaluating a mixed case. */
export class LedgerSourceEvaluation{
 private readonly store:MongoResponsePolicyStore;
 constructor(private readonly connection:Connection,private readonly native:NativePolicyRuntimeEvidence,private readonly operations:PreparedPolicyOperation,
   private readonly ledger:LedgerHistoricalAuthority,private readonly health?:HealthHistoricalAuthority){this.store=new MongoResponsePolicyStore(connection);}
 async execute(tenantId:string,policyId:string,key:string){
  if(process.env.I3_LEDGER_PATH_QUALIFIED!=='true')return {status:'held'};
  if(!/^[a-f0-9]{64}$/.test(key))throw unavailable();
  const snapshot=await this.store.transaction(tenantId,policyId,async tx=>{
   const head=await tx.get<Head>('head','head');if(!head?.enabled||!head.publishedRevision||head.publishedRevision<=policyWithdrawalCutoff(head))throw unavailable();
   const policy=ResponsePolicyV1Schema.parse(await tx.get('revision',String(head.publishedRevision)));
   if(policy.tenantId!==tenantId||policy.policyId!==policyId)throw unavailable();
   const state=await tx.latestCase(locationKey(policy.location));if(!state||state.status!=='active'||state.revision!==policy.revision)throw unavailable();
   const receipt=await tx.get<{hash:string;status:string}>('external-receipt',`ledger-deadline-fact:${key}`);return {policy,state,receipt};
  });
  if(snapshot.receipt?.status==='accepted'){
   const candidate=await this.ledger.prepareKey(snapshot.policy,key);if(!candidate||snapshot.receipt.hash!==policyHash(candidate.fact))throw unavailable();
   return this.store.transaction(tenantId,policyId,async tx=>{if(!await this.ledger.assertCurrent(tx,candidate))throw unavailable();return {status:'duplicate'};});
  }
  const native=await this.native.prepare({policy:snapshot.policy,state:snapshot.state,now:Date.now()}),prepared=await this.ledger.prepareKey(snapshot.policy,key);
  if(!prepared)throw unavailable();const binding=await this.store.transaction(tenantId,policyId,async tx=>tx.session&&await this.ledger.assertCurrent(tx,prepared)?this.ledger.operationBinding(prepared,tx.session):null);if(!binding)throw unavailable();
  const prior=await this.store.transaction(tenantId,policyId,tx=>tx.get<{attemptGeneration:number;operation?:RuleActionableLedgerOperationV1}>('ledger-evaluation-slot',prepared.fact.id));
  if(prior?.operation){const status=await this.operations.status({tenantId,operationId:prior.operation.operationId,inputHash:prior.operation.inputHash});
   if(status.data)await this.operations.recover(prior.operation);else await this.operations.clearUnenrolledLedgerSlot(prior.operation);throw unavailable();}
  const operation=await this.store.transaction(tenantId,policyId,async tx=>{
   const current=await tx.get<CaseState>('case',snapshot.state.id),slot=await tx.get<{attemptGeneration:number;operation?:RuleActionableLedgerOperationV1}>('ledger-evaluation-slot',prepared.fact.id);
   if(policyHash(current)!==policyHash(snapshot.state)||slot?.operation)throw unavailable();const attemptGeneration=slot?.attemptGeneration??0;
   const proofs=this.native.ledgerLineageProofsFor(native,prepared),pointProof=proofs.get(prepared.fact.id);if(!pointProof)throw unavailable();
   const lineageProofHash=policyHash([...proofs.entries()].sort(([a],[b])=>a.localeCompare(b)));
   const predicateProofHash=this.native.predicateProofHashFor(native);
   const body={version:1 as const,purpose:'ledger_source_evaluation' as const,tenantId,operationId:`ledger-evaluation:${policyHash([tenantId,policyId,snapshot.state.id,snapshot.state.version,key,attemptGeneration])}`,
    inputHash:'0'.repeat(64),policyId,policyRevision:snapshot.policy.revision,policyHash:policyHash(snapshot.policy),caseId:snapshot.state.id,caseVersion:snapshot.state.version,
    factSnapshotHash:policyHash(snapshot.state.facts),attemptGeneration,...binding,...(predicateProofHash?{predicateProofHash}:{}),nativeCurrentParentFactId:pointProof.currentParentId,nativeCurrentParentFactHash:pointProof.currentParentHash,lineageProofHash,heads:native.currentHeads,...(native.closedCuts.length?{immutableCuts:native.closedCuts}:{})};
   const value=RuleActionableLedgerOperationV1Schema.parse({...body,inputHash:ruleActionableOperationHash(body)});
   await tx.put('ledger-evaluation-slot',prepared.fact.id,{attemptGeneration,inputHash:value.inputHash,operation:value});return value;
  });
  this.native.bindLedgerOperation(native,operation,prepared);
  if(await this.operations.enrollLedger(operation)!=='open')throw unavailable();
  const session=await this.connection.startSession();let committed=false;
  try{
   const pin=await this.operations.acquire(operation);
   const complete=await this.native.withOperation(native,operation,check=>session.withTransaction(async()=>{
    if(!await check(session))throw unavailable();
    const saved=await this.operations.consumeLedgerInSession(session,operation,pin,tx=>this.native.runInSession(tx,native,async wrapped=>{
     await this.native.refreshForLedgerInSession(wrapped,native);
     const inputs=[...native.inputs,...this.native.healthInputsFor(native),...this.native.visitInputsFor(native),...this.native.predicateInputsFor(native)],authority:PolicyAuthority={verifyMilestone:async()=>null,
      verifyExternal:async(reference,policy)=>reference===`ledger-evidence:${key}`&&policyHash(policy)===policyHash(snapshot.policy)?prepared:null,
      verifyRetainedFact:async(fact,policy)=>policyHash(policy)===policyHash(snapshot.policy)?inputs.find(value=>policyHash(value.fact)===policyHash(fact))??null:null,
      verifyCheckpoint:async checkpoint=>inputs.filter(value=>value.fact.kind==='rule'&&value.fact.checkpoint?.id===checkpoint.checkpointId),
      assertCurrent:async(actual,input:VerifiedInput)=>actual.session===session&&(input.authorityRef.startsWith('health-historical:')?
       !!this.health&&await this.health.assertCurrent(actual,input):input.authorityRef.startsWith('ledger-historical:')?await this.ledger.assertCurrent(actual,input):inputs.some(value=>policyHash(value)===policyHash(input)))&&await check(session),authorizePolicy:async()=>false};
     const store:PolicyStore={transaction:async(tenant,selected,callback)=>{if(tenant!==tenantId||selected!==policyId)throw unavailable();return callback(wrapped);}};
     const coverage={current:async({policy,fact}:{policy:typeof snapshot.policy;fact:VerifiedInput['fact']})=>fact.status==='observed_interval'?
       this.health?.coverage(policy,fact):native.coverage.get(fact.id)};
     const checkpoint={current:async(request:{tenantId:string;registryId:string;ruleId:string;episodeId:string})=>this.native.currentCheckpoint(native,request)};
     const service=new ResponsePolicyService(store,authority,coverage,checkpoint,Date.now,(inner,fact)=>this.native.captureInSession(inner,native,fact),
       (inner,policy,state,facts)=>new ResponsePolicyResultProjection(this.connection,this.native.sourceReader()).record(inner,policy,state,facts),
       async inner=>this.native.effectiveLedgerRootsInSession(inner,native,prepared),undefined,
       async inner=>this.native.predicateProofsInSession(inner,native));
     return service.consumeExternalFact(tenantId,policyId,`ledger-evidence:${key}`);
    }));
    if(!await check(session))throw unavailable();return {saved,active:session.inTransaction()};
   },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000}));
   if(!complete?.active)throw unavailable();committed=true;return complete.saved.result;
  }finally{
   await session.endSession();if(!committed)try{await this.operations.abort(operation);}catch{/* A committed terminal wins a lost reply. */}
   try{await this.operations.release(operation);if(!committed)await this.operations.advanceLedgerSlot(operation);}catch{/* Durable recovery retains the obligation. */}
  }
 }
}
