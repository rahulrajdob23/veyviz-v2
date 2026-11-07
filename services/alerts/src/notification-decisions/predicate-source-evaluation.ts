import type {ClientSession,Connection} from 'mongoose';
import {RuleActionablePredicateTransitionOperationV1Schema,ruleActionableOperationHash,type RuleActionablePredicateTransitionOperationV1} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import {MongoResponsePolicyStore} from '../response-policy/response-policy.store';
import {ResponsePolicyService} from '../response-policy/response-policy.service';
import {ResponsePolicyV1Schema,locationKey,policyHash,policyWithdrawalCutoff,ref,type CaseState,type Head,type PolicyAuthority,type PolicyStore,type PolicyTransaction,type VerifiedInput} from '../response-policy/response-policy.contract';
import {ResponsePolicyResultProjection} from '../response-policy/response-policy-result-projection';
import {CountScopeSchema,scopeKey,verifiedMilestone,type IntakeRow} from '../measurement-rule-counts/measurement-rule-counts.contract';
import {touchActiveAlertsTenant} from './alerts-tenant-fence';
import {NativePolicyRuntimeEvidence} from './native-policy-runtime-evidence';
import {predicatePointId} from './predicate-transition-mapping';
import {PreparedPolicyOperation} from './prepared-policy-operation';
const unavailable=()=>new Error('predicate_source_evaluation_unavailable');
/** Actual owned Count milestone, original SOURCE and a genuine current native pin are all required. */
export class PredicateSourceEvaluation{
 private readonly store:MongoResponsePolicyStore;
 constructor(private readonly connection:Connection,private readonly native:NativePolicyRuntimeEvidence,private readonly operations:PreparedPolicyOperation){this.store=new MongoResponsePolicyStore(connection);}
 private tx<T>(tenantId:string,policyId:string,work:(tx:PolicyTransaction)=>Promise<T>){
  return this.store.transaction(tenantId,policyId,async tx=>{if(!tx.session?.inTransaction())throw unavailable();
   await touchActiveAlertsTenant(this.connection,tx.session,tenantId);return work(tx);});
 }
 /** Verify that this policy has the exact original SOURCE and evaluated/held progress for this episode. */
 async verifyOpening(rawScope:unknown,policyId:string,expectedRevision?:number){
  const scope=CountScopeSchema.parse(rawScope);ref.parse(policyId);
  const snapshot=await this.tx(scope.tenantId,policyId,async tx=>{
   const head=await tx.get<Head>('head','head'),revision=expectedRevision??head?.publishedRevision;if(!head?.enabled||!revision||revision>head.revision||revision<=policyWithdrawalCutoff(head))throw unavailable();
   const policy=ResponsePolicyV1Schema.parse(await tx.get('revision',String(revision))),state=await tx.latestCase(locationKey(policy.location));
   if(policy.tenantId!==scope.tenantId||policy.policyId!==policyId||!state||state.status!=='active'||state.revision!==policy.revision)throw unavailable();return {policy,state};
  });
  const evidence=await this.native.prepare({policy:snapshot.policy,state:snapshot.state,now:Date.now()}),originals=this.native.originalsForCut(evidence);
  if(originals.filter(value=>value.identity.registryId===scope.registryId&&value.evidence.milestone.ruleId===scope.ruleId&&
    value.evidence.milestone.episodeId===scope.episodeId&&value.evidence.milestone.streamGeneration===scope.streamGeneration).length!==1)throw unavailable();
  return {check:(session:ClientSession)=>this.native.assertPredicateDiscoveryInSession(session,evidence)};
 }
 /** Capture private original evidence before recording a fenced withdrawal suppression. */
 async prepareSuppression(rawScope:unknown,policyId:string,revision:number,headHash:string){
  const scope=CountScopeSchema.parse(rawScope);ref.parse(policyId);
  const snapshot=await this.tx(scope.tenantId,policyId,async tx=>{
   const head=await tx.get<Head>('head','head');if(!head||policyHash(head)!==headHash||revision>policyWithdrawalCutoff(head))throw unavailable();
   const policy=ResponsePolicyV1Schema.parse(await tx.get('revision',String(revision))),state=await tx.latestCase(locationKey(policy.location));
   if(policy.tenantId!==scope.tenantId||policy.policyId!==policyId||!state||state.status!=='active'||state.revision!==revision)throw unavailable();return {policy,state};
  });
  const evidence=await this.native.prepare({policy:snapshot.policy,state:snapshot.state,now:Date.now()}),originals=this.native.originalsForCut(evidence);
  if(originals.filter(value=>value.identity.registryId===scope.registryId&&value.evidence.milestone.ruleId===scope.ruleId&&
    value.evidence.milestone.episodeId===scope.episodeId&&value.evidence.milestone.streamGeneration===scope.streamGeneration).length!==1)throw unavailable();
  return {check:(session:ClientSession)=>this.native.assertPredicateSuppressionInSession(session,evidence,headHash)};
 }
 /** Discovery is a private owner read. It cannot create a fact or claim current delivery authority. */
 async discover(rawScope:unknown,milestoneId:string,policyId:string,expectedRevision?:number){
  const scope=CountScopeSchema.parse(rawScope);ref.parse(milestoneId);ref.parse(policyId);
  const retained=await this.tx<IntakeRow|null>(scope.tenantId,scopeKey(scope),tx=>tx.get<IntakeRow>('milestone_input',milestoneId));
  if(!retained)throw unavailable();const milestone=verifiedMilestone(retained.milestone);
  if(retained.hash!==milestone.payloadHash||policyHash(scope)!==policyHash({tenantId:milestone.tenantId,registryId:milestone.registryId,
    ruleId:milestone.ruleId,episodeId:milestone.episodeId,streamGeneration:milestone.streamGeneration}))throw unavailable();
  const snapshot=await this.tx(scope.tenantId,policyId,async tx=>{
   const head=await tx.get<Head>('head','head'),revision=expectedRevision??head?.publishedRevision;if(!head?.enabled||!revision||revision>head.revision||revision<=policyWithdrawalCutoff(head))throw unavailable();
   const policy=ResponsePolicyV1Schema.parse(await tx.get('revision',String(revision))),state=await tx.latestCase(locationKey(policy.location));
   if(policy.tenantId!==scope.tenantId||policy.policyId!==policyId||!state||state.status!=='active'||state.revision!==policy.revision)throw unavailable();return {policy,state};
  });
  const native=await this.native.prepare({policy:snapshot.policy,state:snapshot.state,now:Date.now()}),dispositions:Array<{predicateIndex:number;runGeneration:number;status:'proved'|'indeterminate'|'not_applicable';reason:string;evidenceHash:string}>=[],points=await this.native.preparePredicateCandidates(native,milestone,dispositions);
  const indexes=points.map(point=>point.input.fact.predicateIndex);if(indexes.some(value=>value===undefined)||new Set(indexes).size!==indexes.length)throw unavailable();
  if(dispositions.length===0||dispositions.filter(value=>value.status==='proved').length!==points.length)throw unavailable();
  return {indexes:indexes as number[],dispositions,check:(session:ClientSession)=>this.native.assertPredicateDiscoveryInSession(session,native)};
 }
 async execute(rawScope:unknown,milestoneId:string,policyId:string,predicateIndex:number,expectedRevision?:number){
  const scope=CountScopeSchema.parse(rawScope);ref.parse(milestoneId);ref.parse(policyId);
  if(!Number.isSafeInteger(predicateIndex)||predicateIndex<0||predicateIndex>15)throw unavailable();
  const retained=await this.tx<IntakeRow|null>(scope.tenantId,scopeKey(scope),tx=>tx.get<IntakeRow>('milestone_input',milestoneId));
  if(!retained)throw unavailable();const milestone=verifiedMilestone(retained.milestone);
  if(retained.hash!==milestone.payloadHash||policyHash(scope)!==policyHash({tenantId:milestone.tenantId,registryId:milestone.registryId,
    ruleId:milestone.ruleId,episodeId:milestone.episodeId,streamGeneration:milestone.streamGeneration}))throw unavailable();
  const snapshot=await this.tx(scope.tenantId,policyId,async tx=>{
   const head=await tx.get<Head>('head','head'),revision=expectedRevision??head?.publishedRevision;if(!head?.enabled||!revision||revision>head.revision||revision<=policyWithdrawalCutoff(head))throw unavailable();
   const policy=ResponsePolicyV1Schema.parse(await tx.get('revision',String(revision)));
   const state=await tx.latestCase(locationKey(policy.location));if(policy.tenantId!==scope.tenantId||policy.policyId!==policyId||!state||state.status!=='active'||state.revision!==policy.revision)throw unavailable();
   return {policy,state};
  });
  const predicate=milestone.checkpoint.predicates.find(value=>value.index===predicateIndex);if(!predicate)throw unavailable();
  const expectedId=predicatePointId(scope.tenantId,policyId,scope.registryId,scope.ruleId,scope.episodeId,predicateIndex,predicate.run.generation,milestone.payloadHash);
  const native=await this.native.prepare({policy:snapshot.policy,state:snapshot.state,now:Date.now()});
  if(snapshot.state.facts.some(fact=>fact.id===expectedId)){await this.native.verifyPredicateDuplicate(native,expectedId);return {status:'duplicate' as const};}
  const candidates=await this.native.preparePredicateCandidates(native,milestone);
  const selected=candidates.filter(value=>value.input.fact.predicateIndex===predicateIndex);if(selected.length!==1)throw unavailable();const issued=selected[0];
  const prior=await this.tx<{attemptGeneration:number;operation?:RuleActionablePredicateTransitionOperationV1}|null>(scope.tenantId,policyId,
   tx=>tx.get('predicate-evaluation-slot',issued.input.fact.id));
  if(prior?.operation){const status=await this.operations.status({tenantId:scope.tenantId,operationId:prior.operation.operationId,inputHash:prior.operation.inputHash});
   if(status.data)await this.operations.recover(prior.operation);else await this.operations.clearUnenrolledPredicateSlot(prior.operation);throw unavailable();}
  const operation=await this.tx<RuleActionablePredicateTransitionOperationV1>(scope.tenantId,policyId,async tx=>{
   const state=await tx.get<CaseState>('case',snapshot.state.id),slot=await tx.get<{attemptGeneration:number;operation?:RuleActionablePredicateTransitionOperationV1}>('predicate-evaluation-slot',issued.input.fact.id);
   if(policyHash(state)!==policyHash(snapshot.state)||slot?.operation)throw unavailable();
   const binding=await this.native.registerPredicateInSession(tx,native,issued),attemptGeneration=slot?.attemptGeneration??0,predicateProofHash=this.native.predicateProofHashFor(native,issued);
   if(!predicateProofHash)throw unavailable();
   const body={version:1 as const,purpose:'predicate_transition_evaluation' as const,tenantId:scope.tenantId,
    operationId:`predicate-evaluation:${policyHash([scope.tenantId,policyId,snapshot.state.id,snapshot.state.version,issued.input.fact.id,attemptGeneration])}`,
    inputHash:'0'.repeat(64),policyId,policyRevision:snapshot.policy.revision,policyHash:policyHash(snapshot.policy),caseId:snapshot.state.id,caseVersion:snapshot.state.version,
    factSnapshotHash:policyHash(snapshot.state.facts),attemptGeneration,...binding,registryId:scope.registryId,ruleId:scope.ruleId,episodeId:scope.episodeId,
    milestoneId:milestone.milestoneId,milestoneHash:milestone.payloadHash,checkpointId:milestone.checkpoint.checkpointId,checkpointHash:milestone.checkpoint.payloadHash,
    predicateIndex,runGeneration:issued.input.fact.predicateTransition!.runGeneration,captureEventId:issued.captureEventId,captureFrameHash:issued.captureFrameHash,
    captureReceiptHash:issued.captureReceiptHash,pointFactId:issued.input.fact.id,pointFactHash:policyHash(issued.input.fact),transitionReceiptHash:issued.receiptHash,predicateProofHash,
    heads:native.currentHeads,...(native.closedCuts.length?{immutableCuts:native.closedCuts}:{})};
   const value=RuleActionablePredicateTransitionOperationV1Schema.parse({...body,inputHash:ruleActionableOperationHash(body)});
   await tx.put('predicate-evaluation-slot',issued.input.fact.id,{attemptGeneration,inputHash:value.inputHash,operation:value});return value;
  });
  this.native.bindPredicateOperation(native,operation,issued);if(await this.operations.enrollPredicate(operation)!=='open')throw unavailable();
  const session=await this.connection.startSession();let committed=false;
  try{
   const pin=await this.operations.acquire(operation);
   const complete=await this.native.withOperation(native,operation,check=>session.withTransaction(async()=>{
    if(!await check(session))throw unavailable();
    const saved=await this.operations.consumePredicateInSession(session,operation,pin,tx=>this.native.runInSession(tx,native,async wrapped=>{
     await this.native.refreshForPredicateInSession(wrapped,native);
     const inputs=[...native.inputs,...this.native.healthInputsFor(native),...this.native.visitInputsFor(native),...this.native.predicateInputsFor(native),issued.input];
     const authority:PolicyAuthority={verifyMilestone:async()=>null,verifyExternal:async()=>null,authorizePolicy:async()=>false,
      verifyRetainedFact:async fact=>inputs.find(value=>policyHash(value.fact)===policyHash(fact))??null,
      assertCurrent:async(actual,input:VerifiedInput)=>actual.session===session&&inputs.some(value=>policyHash(value)===policyHash(input))&&await check(session)};
     const scoped:PolicyStore={transaction:async(tenant,selected,callback)=>{if(tenant!==scope.tenantId||selected!==policyId)throw unavailable();return callback(wrapped);}};
     const healthProofs=await this.native.healthProofsFor(native),coverage={current:async({fact}:{fact:VerifiedInput['fact']})=>
       native.coverage.get(fact.id)??healthProofs.get(fact.id)};
     const evaluator=new ResponsePolicyService(scoped,authority,coverage,undefined,Date.now,(inner,fact)=>this.native.captureInSession(inner,native,fact),
      (inner,policy,state,facts)=>new ResponsePolicyResultProjection(this.connection,this.native.sourceReader()).record(inner,policy,state,facts),
      async inner=>this.native.effectiveLedgerRootsInSession(inner,native),undefined,async inner=>this.native.predicateProofsInSession(inner,native,issued));
     return evaluator.consumePredicateTransitionInSession(wrapped,snapshot.policy,issued.input,Date.now());
    }));
    if(!await check(session))throw unavailable();return {saved,active:session.inTransaction()};
   },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000}));
   if(!complete?.active)throw unavailable();committed=true;return complete.saved.result;
  }finally{await session.endSession();if(!committed)try{await this.operations.abort(operation);}catch{/* Durable recovery owns unknown replies. */}
   try{await this.operations.release(operation);if(!committed)await this.operations.advancePredicateSlot(operation);}catch{/* Keep the owner obligation. */}}
 }
}
