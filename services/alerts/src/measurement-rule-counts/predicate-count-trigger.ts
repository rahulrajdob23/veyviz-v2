import type {Connection,Model} from 'mongoose';
import {z} from 'zod';
import {MongoResponsePolicyStore,RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {ResponsePolicyV1Schema,policyHash,policyWithdrawalCutoff,type Head} from '../response-policy/response-policy.contract';
import {touchActiveAlertsTenant} from '../notification-decisions/alerts-tenant-fence';
import {PolicyCandidateSnapshotSchema} from '../notification-decisions/source-owner/notification-policy-manifest';
import {sourceControlPolicyId} from '../notification-decisions/source-owner/notification-source-owner.contract';
import {PredicateSourceEvaluation} from '../notification-decisions/predicate-source-evaluation';
import {CountScopeSchema,countScope,scopeKey,sequenceKey,ownerHash,verifiedMilestone,type CountScope,type CountStore} from './measurement-rule-counts.contract';
import type {RuleMilestoneV1} from '@veyviz/contracts/dist/rule-milestone-v1';
const ref=z.string().min(1).max(200),hash=z.string().regex(/^[a-f0-9]{64}$/),positive=z.number().int().positive().safe();
const dispositionBase={version:z.literal(1),scope:CountScopeSchema,policyId:ref,policyRevision:positive,policyHash:hash,
 milestoneId:ref,intakeHash:hash,checkpointId:ref,checkpointHash:hash,sourceCausalActionId:ref,snapshotHash:hash};
const pointBase={...dispositionBase,predicateIndex:z.number().int().min(0).max(15),runGeneration:z.number().int().nonnegative().safe(),evidenceHash:hash};
const dispositionSchema=z.discriminatedUnion('status',[
 z.object({...pointBase,status:z.literal('proved'),reason:z.literal('verified_false_to_true')}).strict(),
 z.object({...pointBase,status:z.literal('indeterminate'),reason:z.enum(['unknown_prior','unknown_current','clock_overlap_or_bound'])}).strict(),
 z.object({...pointBase,status:z.literal('not_applicable'),reason:z.literal('no_false_to_true')}).strict(),
 z.object({...dispositionBase,status:z.literal('audited_suppressed_policy_withdrawn'),headHash:hash}).strict(),
]);
const unavailable=()=>new Error('predicate_count_trigger_unavailable');
type Owned={version:1;scope:CountScope;milestone:RuleMilestoneV1;intakeHash:string;receiptId:string};
type Cursor={version:1;through:number;openingHash:string;sourceCausalActionId:string;snapshotHash:string};
/** Existing Count child recovery owns the cursor; this class does not poll or accept external policy ids. */
export class PredicateCountTrigger{
 private readonly rows:Model<ResponsePolicyRecord>;private readonly policies:MongoResponsePolicyStore;
 constructor(private readonly connection:Connection,private readonly counts:CountStore,private readonly evaluation:PredicateSourceEvaluation){
  this.rows=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);this.policies=new MongoResponsePolicyStore(connection);
 }
 async reconcile(raw:CountScope){
  const scope=countScope(raw),owned=await this.counts.transaction(scope.tenantId,scopeKey(scope),async tx=>{
   const head=await tx.get<{through:number;lastHash:string;pending?:boolean}>('policy_child','head'),cursor=await tx.get<Cursor>('policy_child','predicate-trigger');
   const openingPosition=await tx.get<{id:string;hash:string}>('policy_child',sequenceKey(1));
   const opening=openingPosition&&await tx.get<Owned>('policy_child',openingPosition.id);
   if(!head||!opening||opening.intakeHash!==openingPosition?.hash||ownerHash(opening.scope)!==ownerHash(scope)||
      opening.milestone.kind!=='opened'||verifiedMilestone(opening.milestone).payloadHash!==opening.intakeHash||
      cursor&&(cursor.version!==1||cursor.openingHash!==opening.intakeHash||cursor.through<0||cursor.through>head.through))throw unavailable();
   // An explicit duplicate reconciliation rechecks the last retained disposition; the due poller
   // stops once the child is complete, so this does not create a second polling loop.
   const next=cursor?.through===head.through?cursor.through:(cursor?.through??0)+1;if(next<1||next>head.through)throw unavailable();
   const position=await tx.get<{id:string;hash:string}>('policy_child',sequenceKey(next)),value=position&&await tx.get<Owned>('policy_child',position.id);
   if(!value||value.intakeHash!==position?.hash||ownerHash(value.scope)!==ownerHash(scope)||verifiedMilestone(value.milestone).payloadHash!==value.intakeHash||
      value.milestone.operationSequence!==next||value.milestone.previousOperationSequence!==next-1)throw unavailable();
   return {head,cursor,opening,value};
  });
  if(!owned)return false;
  const joined=await this.rows.find({tenantId:scope.tenantId,kind:'i4.configured-effect-pending','data.status':'joined',
   'data.candidate.registryId':scope.registryId,'data.candidate.ruleId':scope.ruleId,'data.candidate.operation':'open',
   'data.candidate.decisionId':owned.opening.milestone.checkpoint.checkpointId}).limit(2).readConcern('majority').lean().exec();
  if(joined.length!==1||typeof joined[0].data?.join?.sourceCausalActionId!=='string'||
    !owned.opening.milestone.checkpoint.sources.some(source=>source.eventId===joined[0].data?.candidate?.sourceEventId))throw unavailable();
  const causal=joined[0].data.join.sourceCausalActionId,sourceScope={tenantId:scope.tenantId,policyId:sourceControlPolicyId(scope.tenantId)};
  const snapshot=PolicyCandidateSnapshotSchema.parse((await this.rows.findOne({...sourceScope,kind:'i4.policy-candidates',key:causal}).readConcern('majority').lean().exec())?.data);
  if(snapshot.tenantId!==scope.tenantId||snapshot.registryId!==scope.registryId||snapshot.causalActionId!==causal||
    owned.cursor&&(owned.cursor.sourceCausalActionId!==causal||owned.cursor.snapshotHash!==policyHash(snapshot)))throw unavailable();
  const cohort=new Map<string,{policyId:string;revision:number;policyHash:string}>();
  for(const item of snapshot.pinnedCases){
   if(cohort.has(item.policyId))throw unavailable();cohort.set(item.policyId,item);
  }
  for(const item of snapshot.candidates.filter(value=>value.ruleIds.includes(scope.ruleId))){
   const prior=cohort.get(item.policyId);if(!prior)cohort.set(item.policyId,item);
   else if(prior.revision===item.revision&&prior.policyHash!==item.policyHash)throw unavailable();
  }
  if(!cohort.size)throw unavailable();
  const active:Array<{policyId:string;revision:number;policyHash:string}>=[],withdrawn:Array<{item:{policyId:string;revision:number;policyHash:string};headHash:string}>=[];
  for(const item of cohort.values()){
   const result=await this.policies.transaction(scope.tenantId,item.policyId,async tx=>{
    if(!tx.session)throw unavailable();await touchActiveAlertsTenant(this.connection,tx.session,scope.tenantId);
    const head=await tx.get<Head>('head','head');if(!head)throw unavailable();
    if(item.revision<=policyWithdrawalCutoff(head))return {withdrawn:true as const,headHash:policyHash(head)};
    const policy=ResponsePolicyV1Schema.parse(await tx.get('revision',String(item.revision)));
    if(!head.enabled||head.revision<item.revision||policyHash(policy)!==item.policyHash||policy.tenantId!==scope.tenantId)throw unavailable();
    return {withdrawn:false as const};
   });if(result.withdrawn)withdrawn.push({item,headHash:result.headHash});else active.push(item);
  }
  const isTransition=owned.value.milestone.kind==='evidence'&&owned.value.milestone.boundary==='predicate_transition';
  for(const item of active){
   await this.evaluation.verifyOpening(scope,item.policyId,item.revision);
   if(isTransition){const discovery=await this.evaluation.discover(scope,owned.value.milestone.milestoneId,item.policyId,item.revision);
    for(const index of discovery.indexes){const result=await this.evaluation.execute(scope,owned.value.milestone.milestoneId,item.policyId,index,item.revision);
     if(result.status!=='accepted'&&result.status!=='duplicate')throw unavailable();}}
  }
  // Reconstruct private proofs after evaluations: accepted points may have advanced case state.
  const suppressions:Array<{entry:(typeof withdrawn)[number];proof:Awaited<ReturnType<PredicateSourceEvaluation['prepareSuppression']>>}>=[];for(const entry of withdrawn)suppressions.push({entry,proof:await this.evaluation.prepareSuppression(scope,entry.item.policyId,entry.item.revision,entry.headHash)});
  const checks:Array<{item:(typeof active)[number];proof:Awaited<ReturnType<PredicateSourceEvaluation['verifyOpening']>>;dispositions?:Awaited<ReturnType<PredicateSourceEvaluation['discover']>>['dispositions']}>=[];
  for(const item of active){
   if(isTransition){const proof=await this.evaluation.discover(scope,owned.value.milestone.milestoneId,item.policyId,item.revision);checks.push({item,proof,dispositions:proof.dispositions});}
   else checks.push({item,proof:await this.evaluation.verifyOpening(scope,item.policyId,item.revision)});
  }
  return this.counts.transaction(scope.tenantId,scopeKey(scope),async tx=>{
   if(!tx.session?.inTransaction())throw unavailable();await touchActiveAlertsTenant(this.connection,tx.session,scope.tenantId);
   const head=await tx.get<{through:number;lastHash:string;pending?:boolean}>('policy_child','head'),cursor=await tx.get<Cursor>('policy_child','predicate-trigger');
   const position=await tx.get<{id:string;hash:string}>('policy_child',sequenceKey(owned.value.milestone.operationSequence)),value=position&&await tx.get<Owned>('policy_child',position.id);
   const input=await tx.get<{hash:string;milestone:RuleMilestoneV1}>('milestone_input',owned.value.milestone.milestoneId);
   const dispatch=await tx.get<{status:string;receiptId?:string}>('policy_dispatch',owned.value.milestone.milestoneId);
   const openingPosition=await tx.get<{id:string;hash:string}>('policy_child',sequenceKey(1));
   const retainedOpening=openingPosition&&await tx.get<Owned>('policy_child',openingPosition.id);
   const currentSnapshot=await this.rows.findOne({...sourceScope,kind:'i4.policy-candidates',key:causal}).session(tx.session).lean().exec();
   const currentJoin=await this.rows.findOne({_id:Reflect.get(joined[0],'_id')}).session(tx.session).lean().exec();
   if(!head||ownerHash(head)!==ownerHash(owned.head)||ownerHash(cursor??null)!==ownerHash(owned.cursor??null)||
     ownerHash(value??null)!==ownerHash(owned.value)||position?.hash!==owned.value.intakeHash||
     !input||input.hash!==owned.value.intakeHash||ownerHash(input.milestone)!==ownerHash(owned.value.milestone)||
     dispatch?.status!=='owned'||dispatch.receiptId!==owned.value.receiptId||openingPosition?.hash!==owned.opening.intakeHash||
     ownerHash(retainedOpening??null)!==ownerHash(owned.opening)||
     policyHash(currentSnapshot?.data)!==policyHash(snapshot)||ownerHash(currentJoin?.data)!==ownerHash(joined[0].data))throw unavailable();
   const saveDisposition=async(key:string,raw:unknown)=>{const body=dispositionSchema.parse(raw),old=await tx.get('predicate-disposition',key);
    if(old&&ownerHash(dispositionSchema.parse(old))!==ownerHash(body))throw unavailable();if(!old)await tx.append('predicate-disposition',key,body);};
   for(const check of checks){if(!await check.proof.check(tx.session))throw unavailable();
    if(check.dispositions)for(const disposition of check.dispositions){
      const body={version:1,scope,policyId:check.item.policyId,policyRevision:check.item.revision,policyHash:check.item.policyHash,
       milestoneId:owned.value.milestone.milestoneId,intakeHash:owned.value.intakeHash,checkpointId:owned.value.milestone.checkpoint.checkpointId,
       checkpointHash:owned.value.milestone.checkpoint.payloadHash,sourceCausalActionId:causal,snapshotHash:policyHash(snapshot),...disposition};
      await saveDisposition(policyHash([body.milestoneId,body.policyId,body.policyRevision,body.predicateIndex]),body);
    }
   }
   for(const suppression of suppressions){const {entry}=suppression;if(!await suppression.proof.check(tx.session))throw unavailable();
    await this.policies.inSession(scope.tenantId,entry.item.policyId,tx.session,async policyTx=>{
    const head=await policyTx.get<Head>('head','head');if(!head||policyHash(head)!==entry.headHash||entry.item.revision>policyWithdrawalCutoff(head))throw unavailable();
    const body={version:1,scope,policyId:entry.item.policyId,policyRevision:entry.item.revision,policyHash:entry.item.policyHash,
      milestoneId:owned.value.milestone.milestoneId,intakeHash:owned.value.intakeHash,checkpointId:owned.value.milestone.checkpoint.checkpointId,
      checkpointHash:owned.value.milestone.checkpoint.payloadHash,sourceCausalActionId:causal,snapshotHash:policyHash(snapshot),
      status:'audited_suppressed_policy_withdrawn',headHash:entry.headHash};
    await saveDisposition(policyHash([body.milestoneId,body.policyId,body.policyRevision,'withdrawn']),body);
   });}
   const next:Cursor={version:1,through:owned.value.milestone.operationSequence,openingHash:owned.opening.intakeHash,sourceCausalActionId:causal,snapshotHash:policyHash(snapshot)};
   await tx.put('policy_child','predicate-trigger',next);
   if(next.through===head.through)await tx.put('policy_child','head',{...head,pending:false});
   return true;
  });
 }
}
