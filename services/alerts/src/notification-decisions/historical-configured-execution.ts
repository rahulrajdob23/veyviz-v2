import {z} from 'zod';
import type {ClientSession} from 'mongoose';
import {RuleActionableCutOperationV1Schema,ruleActionableOperationHash,ruleActionableTerminalHash,
  type RuleActionableCutOperationV1,type RuleActionablePinV1} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {occurrenceId,type ClosedOccurrence,type NotificationDecision} from './notification-decisions.contract';
import type {ConfiguredPolicyCut} from './configured-policy-cut';
import type {PreparedPolicyOperation} from './prepared-policy-operation';
import type {ConfiguredProviderBinding} from './configured-provider-execution';

type Current=Awaited<ReturnType<ConfiguredPolicyCut['prepareCurrent']>>;
const hash=z.string().regex(/^[a-f0-9]{64}$/);
const sealSchema=z.object({version:z.literal(1),cutHash:hash,bindingHash:hash,proofHash:hash}).strict();
export type HistoricalExecutionSeal=z.infer<typeof sealSchema>;
const unavailable=()=>new Error('historical_configured_execution_unavailable');
const proof=(operation:RuleActionableCutOperationV1)=>({sourceCausalActionId:operation.sourceCausalActionId,sourceCompletionHash:operation.sourceCompletionHash,
  candidateSetHash:operation.candidateSetHash,progressSetHash:operation.progressSetHash,actionableSetHash:operation.actionableSetHash,
  triggerHash:operation.triggerHash,occurrenceId:operation.occurrenceId,heads:operation.heads,immutableCuts:operation.immutableCuts,
  ...(operation.predicateProofHash?{predicateProofHash:operation.predicateProofHash}:{})});
const providerId=(binding:ConfiguredProviderBinding,cutHash:string)=>`configured-provider-cut:${ruleEpisodeHash([binding,cutHash])}`;

/** Operation strategy only. The existing admission/provider engine retains all effect and recovery control. */
export class HistoricalConfiguredExecution {
  private readonly issued=new WeakMap<object,string>();
  constructor(private readonly owner:Pick<ConfiguredPolicyCut,'prepareCurrent'>,
    private readonly operations:Pick<PreparedPolicyOperation,'enrollHistoricalAdmission'|'consumeHistoricalAdmissionInSession'>){}
  /** Only the real cut owner's reconstruction can enter this strategy's private issuance set. */
  async prepareCurrent(cut:ClosedOccurrence,now:number){
    const current=await this.owner.prepareCurrent(cut,now);this.issued.set(current,this.fingerprint(current));return current;
  }
  private fingerprint(current:Current){return ruleEpisodeHash([current.cut,current.proof,current.heads,current.immutableCuts]);}
  private current(value:Current){
    if(this.issued.get(value)!==this.fingerprint(value)||value.cut.validUntil<=Date.now()||!value.proof||
      value.cut.trigger.tenantId!==value.evidence.receipt.tenantId||!value.proof.sourceCausalActionId)throw unavailable();
    return value;
  }
  private operation(current:Current,operationId:string,attemptGeneration:number){
    this.current(current);
    const body={version:1 as const,purpose:'configured_cut' as const,tenantId:current.cut.trigger.tenantId,operationId,inputHash:'0'.repeat(64),
      occurrenceId:occurrenceId(current.cut.trigger),triggerHash:ruleEpisodeHash(current.cut.trigger),...current.proof,
      attemptGeneration,heads:current.heads,...(current.immutableCuts.length?{immutableCuts:current.immutableCuts}:{})};
    return RuleActionableCutOperationV1Schema.parse({...body,inputHash:ruleActionableOperationHash(body)});
  }
  async prepareAdmission(current:Current,decision:NotificationDecision,cut:ClosedOccurrence){
    this.current(current);
    if(ruleEpisodeHash(current.cut)!==ruleEpisodeHash(cut)||decision.tenantId!==cut.trigger.tenantId||decision.occurrenceId!==occurrenceId(cut.trigger))throw unavailable();
    if(!Number.isSafeInteger(decision.revision)||decision.revision<0)throw unavailable();
    const operation=this.operation(current,`configured-historical-admission:${ruleEpisodeHash([decision.tenantId,decision.occurrenceId,decision.key,decision.revision,ruleEpisodeHash(cut)])}`,decision.revision);
    await this.operations.enrollHistoricalAdmission(operation,decision.key,cut);return operation;
  }
  consumeAdmission<T>(session:ClientSession,operation:RuleActionableCutOperationV1,pin:RuleActionablePinV1,decisionKey:string,cut:ClosedOccurrence,work:()=>Promise<T>){
    return this.operations.consumeHistoricalAdmissionInSession(session,operation,pin,decisionKey,cut,work);
  }
  prepareProvider(current:Current,binding:ConfiguredProviderBinding){
    this.current(current);
    if(binding.tenantId!==current.cut.trigger.tenantId||binding.occurrenceId!==occurrenceId(current.cut.trigger))throw unavailable();
    const cutHash=ruleEpisodeHash(current.cut),operation=this.operation(current,providerId(binding,cutHash),binding.attemptNumber-1);
    const seal=sealSchema.parse({version:1,cutHash,bindingHash:ruleEpisodeHash(binding),proofHash:ruleEpisodeHash(proof(operation))});
    this.assertProvider(operation,binding,seal);return {operation,seal};
  }
  /** Cold recovery accepts only the exact persisted job/claim/payload binding and internally retained minimal seal. */
  assertProvider(raw:unknown,binding:ConfiguredProviderBinding,rawSeal:unknown){
    const operation=RuleActionableCutOperationV1Schema.parse(raw),seal=sealSchema.parse(rawSeal);
    if(ruleActionableOperationHash(operation)!==operation.inputHash||operation.tenantId!==binding.tenantId||operation.occurrenceId!==binding.occurrenceId||
      operation.operationId!==providerId(binding,seal.cutHash)||operation.attemptGeneration!==binding.attemptNumber-1||
      seal.bindingHash!==ruleEpisodeHash(binding)||seal.proofHash!==ruleEpisodeHash(proof(operation)))throw unavailable();
    return seal;
  }
  committedTerminal(operation:RuleActionableCutOperationV1,binding:ConfiguredProviderBinding,seal:unknown){
    const checked=this.assertProvider(operation,binding,seal),unsigned={status:'committed' as const,cutHash:checked.cutHash,terminalHash:'0'.repeat(64)};
    return {...unsigned,terminalHash:ruleActionableTerminalHash(operation,unsigned)};
  }
}
