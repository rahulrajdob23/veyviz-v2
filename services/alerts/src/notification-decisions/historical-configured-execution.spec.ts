// Protocol/strategy tests only. The cut owner is a fixture boundary here; these do not prove native completeness or delivery.
import {ruleActionableOperationHash,ruleActionablePinHash,ruleActionableTerminalHash,type RuleActionablePinV1} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import type {ClientSession,Connection} from 'mongoose';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {RESPONSE_POLICY_MODEL} from '../response-policy/response-policy.store';
import {HistoricalConfiguredExecution} from './historical-configured-execution';
import {ConfiguredCurrentAuthority} from './configured-current-authority';
import {ConfiguredProviderExecution,type ConfiguredProviderBinding} from './configured-provider-execution';
import type {ConfiguredPolicyCut} from './configured-policy-cut';
import type {PreparedPolicyOperation} from './prepared-policy-operation';
import {actionable,closed,recipient,trigger} from './notification-decisions.test-fixtures';
import {occurrenceId,type NotificationDecision,type NotificationTransaction,type OccurrenceAuthority} from './notification-decisions.contract';

const sha=(letter:string)=>letter.repeat(64);
function fixture(){
  const event=trigger('scheduled','scheduled_transition'),fact=actionable('historic'),cut=closed(event,[{id:'historic',actionable:fact}]);
  const head={tenantId:event.tenantId,registryId:'camera-a',ruleId:'native-rule',episodeId:'original-episode',streamGeneration:1,
    decisionThrough:2,checkpointId:'closed-checkpoint',checkpointHash:sha('a')};
  const immutableCut={...head,openingCheckpointHash:sha('b'),closingMilestoneHash:sha('c')};
  const current={cut,heads:[],immutableCuts:[immutableCut],proof:{sourceCausalActionId:'original-source',sourceCompletionHash:sha('d'),
    candidateSetHash:sha('e'),progressSetHash:sha('f'),actionableSetHash:sha('a')},evidence:{receipt:{tenantId:event.tenantId}}} as unknown as Awaited<ReturnType<ConfiguredPolicyCut['prepareCurrent']>>;
  const owner={prepareCurrent:jest.fn(async()=>current),withCurrentEvidence:jest.fn(async(_current:unknown,_operation:unknown,work:(check:(session:ClientSession)=>Promise<boolean>)=>Promise<unknown>)=>work(async()=>true)),
    assertCurrentInSession:jest.fn(async()=>true)};
  const enrollHistoricalAdmission=jest.fn(async(_operation:unknown,_key:string,_cut:unknown)=>undefined),consumeHistoricalAdmissionInSession=jest.fn(async(_session:ClientSession,_operation:unknown,_pin:unknown,_key:string,_cut:unknown,work:()=>Promise<unknown>)=>work());
  const operations={enrollHistoricalAdmission,consumeHistoricalAdmissionInSession,registerHistoricalAdmissionOwner:jest.fn((_owner:unknown)=>undefined),
    enroll:jest.fn(async(_operation:unknown,_key:string)=>undefined),acquire:jest.fn(async(operation:any)=>{
    const body={version:1 as const,tenantId:operation.tenantId,operationId:operation.operationId,inputHash:operation.inputHash,heads:operation.heads,...(operation.immutableCuts?{immutableCuts:operation.immutableCuts}:{}),
      issuedAt:Date.now(),validUntil:Date.now()+5000,pinHash:sha('0')};return {...body,pinHash:ruleActionablePinHash(body)};
  }),consumeInSession:jest.fn(async(_session:ClientSession,_operation:unknown,_pin:unknown,_key:string,work:()=>Promise<unknown>)=>work()),
    abort:jest.fn(async()=>undefined),release:jest.fn(async()=>undefined)};
  const strategy=new HistoricalConfiguredExecution(owner as never,operations as never),person=recipient(['historic']);
  const decision={version:1,tenantId:event.tenantId,occurrenceId:occurrenceId(event),key:sha('d'),recipientKey:person.recipientKey,channel:person.channel,
    recipient:person,cutHash:ruleEpisodeHash({trigger:cut.trigger,reasonCut:cut.reasonCut,reasons:cut.reasons}),payload:{version:1,tenantId:event.tenantId,occurrenceId:occurrenceId(event),
      reference:'notification',reasonIds:['historic'],actionableIds:[fact.id],registryIds:['camera-a'],incidentIds:['incident-a'],severity:'high',occurredAt:Date.now()},
    payloadHash:sha('e'),status:'pending',revision:3} as NotificationDecision;
  const binding:ConfiguredProviderBinding={version:1,tenantId:event.tenantId,jobId:'a'.repeat(24),claimToken:'claim-1',attemptNumber:1,providerRequestKey:'provider-request-1',
    channel:'email',provider:'smtp',recipientHash:`sha256:${sha('b')}`,referenceHash:sha('c'),jobPayloadHash:sha('d'),decisionKey:decision.key,decisionHash:ruleEpisodeHash(decision),
    notificationPayloadHash:decision.payloadHash,occurrenceId:decision.occurrenceId,expiresAt:Date.now()+60000,previousExecutionHash:ruleEpisodeHash(null)};
  return {event,cut,current,owner,operations,strategy,decision,binding};
}

describe('historical configured operation strategy — no provider effects',()=>{
  it('binds the retained predicate proof through admission and provider recovery',async()=>{
    const f=fixture();f.current.proof.predicateProofHash=sha('b');
    const issued=await f.strategy.prepareCurrent(f.cut,Date.now());
    const admission=await f.strategy.prepareAdmission(issued,f.decision,f.cut);
    expect(admission.predicateProofHash).toBe(sha('b'));
    const {operation,seal}=f.strategy.prepareProvider(issued,f.binding);
    expect(operation.predicateProofHash).toBe(sha('b'));
    expect(f.strategy.assertProvider(operation,f.binding,seal)).toEqual(seal);
    const changed={...operation,predicateProofHash:sha('c')};
    changed.inputHash=ruleActionableOperationHash(changed);
    expect(()=>f.strategy.assertProvider(changed,f.binding,seal)).toThrow('historical_configured_execution_unavailable');
  });
  it('requires a private real-owner issuance even for a syntactically valid complete-looking current',async()=>{
    const f=fixture();expect(()=>f.strategy.prepareProvider(f.current,f.binding)).toThrow('historical_configured_execution_unavailable');
    const issued=await f.strategy.prepareCurrent(f.cut,Date.now());expect(f.owner.prepareCurrent).toHaveBeenCalledWith(f.cut,expect.any(Number));
    expect(()=>f.strategy.prepareProvider(structuredClone(issued),f.binding)).toThrow('historical_configured_execution_unavailable');
    expect(f.strategy.prepareProvider(issued,f.binding).operation).toMatchObject({purpose:'configured_cut',heads:[],immutableCuts:f.current.immutableCuts,
      sourceCausalActionId:'original-source',sourceCompletionHash:sha('d'),candidateSetHash:sha('e'),progressSetHash:sha('f'),actionableSetHash:sha('a')});
  });
  it.each(['current','immutable','mixed'] as const)('carries the exact owner %s evidence set without empty immutable-cut arrays',async kind=>{
    const f=fixture(),{openingCheckpointHash:_opening,closingMilestoneHash:_closing,...head}=f.current.immutableCuts[0];
    f.current.heads=kind==='immutable'?[]:[{...head,episodeId:'reopened-episode'}];if(kind==='current')f.current.immutableCuts=[];
    const current=await f.strategy.prepareCurrent(f.cut,Date.now()),{operation}=f.strategy.prepareProvider(current,f.binding);
    expect(operation.heads).toEqual(current.heads);
    if(kind==='current')expect(operation).not.toHaveProperty('immutableCuts');else expect(operation.immutableCuts).toEqual(current.immutableCuts);
  });
  it('binds the exact physical job, claim, payload, current decision and current cut into distinct operation identity',async()=>{
    const f=fixture(),issued=await f.strategy.prepareCurrent(f.cut,Date.now()),original=f.strategy.prepareProvider(issued,f.binding);
    expect(original.operation.inputHash).toBe(ruleActionableOperationHash(original.operation));
    for(const change of [{jobId:'b'.repeat(24)},{claimToken:'claim-2',attemptNumber:2},{jobPayloadHash:sha('f')},{decisionHash:sha('a')},{providerRequestKey:'provider-request-2'}]){
      const next=f.strategy.prepareProvider(issued,{...f.binding,...change});expect(next.operation.operationId).not.toBe(original.operation.operationId);
      expect(()=>f.strategy.assertProvider(original.operation,{...f.binding,...change},original.seal)).toThrow();
    }
    const freshFixture=fixture();freshFixture.current.cut.validUntil+=1;const fresh=await freshFixture.strategy.prepareCurrent(freshFixture.cut,Date.now());
    expect(freshFixture.strategy.prepareProvider(fresh,f.binding).operation.operationId).not.toBe(original.operation.operationId);
    expect(original.operation.sourceCausalActionId).not.toBe(f.cut.trigger.causalActionId);
  });
  it('rejects mutation of the issued current proof, expiry, foreign scope and forged minimal seals',async()=>{
    const f=fixture(),issued=await f.strategy.prepareCurrent(f.cut,Date.now()),{operation,seal}=f.strategy.prepareProvider(issued,f.binding);
    expect(()=>f.strategy.prepareProvider(issued,{...f.binding,tenantId:'foreign'})).toThrow();
    expect(()=>f.strategy.assertProvider(operation,f.binding,{...seal,cutHash:sha('f')})).toThrow();
    expect(()=>f.strategy.assertProvider(operation,f.binding,{...seal,bindingHash:sha('f')})).toThrow();
    expect(()=>f.strategy.assertProvider(operation,f.binding,{...seal,proofHash:sha('f')})).toThrow();
    const changed={...operation,candidateSetHash:sha('a')},rehashed={...changed,inputHash:ruleActionableOperationHash(changed)};
    expect(()=>f.strategy.assertProvider(rehashed,f.binding,seal)).toThrow();
    issued.proof.progressSetHash=sha('a');expect(()=>f.strategy.prepareProvider(issued,f.binding)).toThrow();
    const expired=fixture(),old=await expired.strategy.prepareCurrent(expired.cut,Date.now());old.cut.validUntil=Date.now()-1;
    await expect(expired.strategy.prepareAdmission(old,expired.decision,old.cut)).rejects.toThrow();expect(expired.operations.enrollHistoricalAdmission).not.toHaveBeenCalled();
  });
  it('uses a minimal authenticated seal for the configured-cut terminal and cold recovery without storing the cut payload',async()=>{
    const f=fixture(),current=await f.strategy.prepareCurrent(f.cut,Date.now()),{operation,seal}=f.strategy.prepareProvider(current,f.binding),cold=fixture().strategy;
    expect(Object.keys(seal).sort()).toEqual(['bindingHash','cutHash','proofHash','version']);
    expect(JSON.stringify({operation,seal})).not.toMatch(/recipientRef|incidentIds|reasonCut|https?:|@/);
    const terminal=cold.committedTerminal(operation,f.binding,seal);
    expect(terminal).toEqual({status:'committed',cutHash:ruleEpisodeHash(f.cut),terminalHash:ruleActionableTerminalHash(operation,{status:'committed',cutHash:ruleEpisodeHash(f.cut),terminalHash:sha('0')})});
    expect(terminal).not.toHaveProperty('decisionHash');expect(terminal).not.toHaveProperty('evaluationHash');
  });
  it('enrolls the deterministic exact decision revision and delegates canonical-job admission to the prepared operation owner',async()=>{
    const f=fixture(),current=await f.strategy.prepareCurrent(f.cut,Date.now()),operation=await f.strategy.prepareAdmission(current,f.decision,f.cut);
    expect(operation.operationId).toBe(`configured-historical-admission:${ruleEpisodeHash([f.decision.tenantId,f.decision.occurrenceId,f.decision.key,f.decision.revision,ruleEpisodeHash(f.cut)])}`);
    expect(operation.attemptGeneration).toBe(f.decision.revision);expect(f.operations.enrollHistoricalAdmission).toHaveBeenCalledWith(operation,f.decision.key,f.cut);
    const session={} as ClientSession,pin={} as RuleActionablePinV1,work=jest.fn(async()=>7);
    expect(await f.strategy.consumeAdmission(session,operation,pin,f.decision.key,f.cut,work)).toBe(7);
    expect(f.operations.consumeHistoricalAdmissionInSession).toHaveBeenCalledWith(session,operation,pin,f.decision.key,f.cut,work);
    expect(f.operations.enroll).not.toHaveBeenCalled();expect(f.operations.consumeInSession).not.toHaveBeenCalled();
  });
  it('keeps the default admission operation shape and legacy notification-attempt hash unchanged',async()=>{
    const f=fixture(),{openingCheckpointHash:_opening,closingMilestoneHash:_closing,...head}=f.current.immutableCuts[0];f.current.heads=[head];
    const source={assertTriggerInSession:jest.fn(),assertCutInSession:jest.fn(),current:jest.fn()} as unknown as OccurrenceAuthority;
    const authority=new ConfiguredCurrentAuthority(f.owner as never,f.operations as never,source,async()=>f.cut);
    expect(await authority.current(f.event,[{kind:'i3_actionable'}] as never,Date.now())).toEqual(f.cut);await authority.prepareDispatch(f.decision,f.cut);
    const operation=f.operations.enroll.mock.calls[0]?.[0] as any;
    expect(operation).not.toHaveProperty('purpose');expect(operation).not.toHaveProperty('immutableCuts');expect(operation.operationId).toMatch(/^configured-dispatch:/);
    expect(operation.notificationAttemptHash).toBe(ruleEpisodeHash(['i4-current-actionable',f.decision.tenantId,f.cut.trigger.causalActionId,f.decision.key]));
    expect(operation.inputHash).toBe(ruleActionableOperationHash(operation));expect(f.operations.enrollHistoricalAdmission).not.toHaveBeenCalled();
  });
  it('requires the exact configured strategy and private current token at provider operation preparation',async()=>{
    const f=fixture(),source={} as OccurrenceAuthority,authority=new ConfiguredCurrentAuthority(f.owner as never,f.operations as never,source,async()=>f.cut,f.strategy);
    const prepared=await authority.prepareProviderCurrent(f.event,[{kind:'i3_actionable'}] as never);
    expect(()=>authority.prepareHistoricalProvider({},f.binding,f.strategy)).toThrow('notification_provider_current_unavailable');
    expect(()=>authority.prepareHistoricalProvider(prepared.token,f.binding,fixture().strategy)).toThrow('notification_provider_current_unavailable');
    expect(authority.prepareHistoricalProvider(prepared.token,f.binding,f.strategy).operation.purpose).toBe('configured_cut');
    await authority.withProviderCurrent(prepared.token,authority.prepareHistoricalProvider(prepared.token,f.binding,f.strategy).operation,async()=>undefined);
    expect(()=>authority.prepareHistoricalProvider(prepared.token,f.binding,f.strategy)).toThrow('notification_provider_current_unavailable');
  });
  it('reuses admission session fencing and repeats the issued proof check around the same owner callback',async()=>{
    const f=fixture(),authority=new ConfiguredCurrentAuthority(f.owner as never,f.operations as never,{} as OccurrenceAuthority,async()=>f.cut,f.strategy);
    await authority.current(f.event,[{kind:'i3_actionable'}] as never,Date.now());const token=await authority.prepareDispatch(f.decision,f.cut),session={} as ClientSession,foreign={} as ClientSession;
    await authority.withAdmission(token,async()=>{
      expect(await authority.consumeAdmission(token,session,f.decision.key,async()=>9)).toBe(9);
      await expect(authority.consumeAdmission(token,foreign,f.decision.key,async()=>10)).rejects.toThrow('notification_current_dispatch_lease_unavailable');
      return 9;
    });
    expect(f.operations.consumeHistoricalAdmissionInSession).toHaveBeenCalledTimes(1);
    await expect(authority.withAdmission(token,async()=>0)).rejects.toThrow('notification_current_dispatch_lease_unavailable');
    expect(f.operations.release).toHaveBeenCalledTimes(1);
  });
  it('registers a real-owner callback that refuses direct syntactic operations outside the exact active admission',async()=>{
    const f=fixture(),authority=new ConfiguredCurrentAuthority(f.owner as never,f.operations as never,{} as OccurrenceAuthority,async()=>f.cut,f.strategy);
    const registered=f.operations.registerHistoricalAdmissionOwner.mock.calls[0][0] as {
      assertInSession(tx:NotificationTransaction,operation:unknown,key:string,cut:typeof f.cut):Promise<boolean>};
    await authority.current(f.event,[{kind:'i3_actionable'}] as never,Date.now());const token=await authority.prepareDispatch(f.decision,f.cut);
    const operation=f.operations.enrollHistoricalAdmission.mock.calls[0][0],session={} as ClientSession,tx={session} as NotificationTransaction;
    expect(await registered.assertInSession(tx,operation,f.decision.key,f.cut)).toBe(false);
    await authority.withAdmission(token,async()=>{
      expect(await registered.assertInSession(tx,operation,f.decision.key,f.cut)).toBe(true);
      expect(f.owner.assertCurrentInSession).toHaveBeenCalledWith(tx,f.current,f.cut,expect.any(Function));
      expect(await registered.assertInSession({session:{} as ClientSession} as NotificationTransaction,operation,f.decision.key,f.cut)).toBe(false);
      expect(await registered.assertInSession(tx,operation,sha('f'),f.cut)).toBe(false);
      f.owner.assertCurrentInSession.mockResolvedValueOnce(false);expect(await registered.assertInSession(tx,operation,f.decision.key,f.cut)).toBe(false);
      return undefined;
    });
    expect(await registered.assertInSession(tx,operation,f.decision.key,f.cut)).toBe(false);
  });
  it('refuses a provider lease as historical admission proof while preserving its real current-cut check',async()=>{
    const f=fixture(),authority=new ConfiguredCurrentAuthority(f.owner as never,f.operations as never,{} as OccurrenceAuthority,async()=>f.cut,f.strategy);
    const registered=f.operations.registerHistoricalAdmissionOwner.mock.calls[0][0] as {
      assertInSession(tx:NotificationTransaction,operation:unknown,key:string,cut:typeof f.cut):Promise<boolean>};
    const prepared=await authority.prepareProviderCurrent(f.event,[{kind:'i3_actionable'}] as never),
      operation=authority.prepareHistoricalProvider(prepared.token,f.binding,f.strategy).operation,tx={session:{} as ClientSession} as NotificationTransaction;
    await authority.withProviderCurrent(prepared.token,operation,async()=>{
      expect(await registered.assertInSession(tx,operation,f.decision.key,f.cut)).toBe(false);
      expect(f.owner.assertCurrentInSession).not.toHaveBeenCalled();
      expect(await authority.assertCutInSession(tx,f.cut)).toBe(true);
      expect(f.owner.assertCurrentInSession).toHaveBeenCalledWith(tx,f.current,f.cut,expect.any(Function));
    });
  });
  it('holds historical recovery without the installed strategy and checks the minimal seal through the existing provider engine',async()=>{
    const f=fixture(),current=await f.strategy.prepareCurrent(f.cut,Date.now()),{operation,seal}=f.strategy.prepareProvider(current,f.binding);
    const connection={models:{[RESPONSE_POLICY_MODEL]:{}},model:jest.fn(()=>({}))} as unknown as Connection;
    const legacy=new ConfiguredProviderExecution(connection,{} as never,{} as never,{} as never,{} as PreparedPolicyOperation);
    const historical=new ConfiguredProviderExecution(connection,{} as never,{} as never,{} as never,{} as PreparedPolicyOperation,f.strategy);
    expect(()=>Reflect.get(legacy,'operation').call(legacy,operation)).toThrow();
    expect(Reflect.get(historical,'operation').call(historical,operation)).toEqual(operation);
    expect(()=>Reflect.get(historical,'assertBinding').call(historical,operation,f.binding,seal)).not.toThrow();
    expect(()=>Reflect.get(historical,'assertBinding').call(historical,operation,{...f.binding,claimToken:'foreign'},seal)).toThrow();
    const terminal=f.strategy.committedTerminal(operation,f.binding,seal);
    expect(()=>Reflect.get(historical,'assertTerminal').call(historical,operation,f.binding,seal,terminal)).not.toThrow();
    expect(()=>Reflect.get(historical,'assertTerminal').call(historical,operation,f.binding,seal,{...terminal,cutHash:sha('f')})).toThrow();
  });
  it('keeps an indeterminate historical provider marker in reconciliation without invoking another request',async()=>{
    const f=fixture(),issued=await f.strategy.prepareCurrent(f.cut,Date.now()),{operation}=f.strategy.prepareProvider(issued,f.binding);
    const model=jest.fn(()=>({})),engine=new ConfiguredProviderExecution({models:{[RESPONSE_POLICY_MODEL]:{}},model} as unknown as Connection,{} as never,{} as never,{} as never,{} as PreparedPolicyOperation,f.strategy),invoke=jest.fn(async()=>undefined);
    const job={_id:f.binding.jobId,tenantId:f.binding.tenantId,claimToken:'later-claim',i4Execution:{version:1,operationId:operation.operationId,inputHash:operation.inputHash,
      claimToken:f.binding.claimToken,state:'returned',outcome:'indeterminate'}};
    expect(await engine.execute(job as never,invoke)).toBe('reconcile');expect(invoke).not.toHaveBeenCalled();
  });
  it('keeps the existing synchronous once-only provider permit with a historical operation',async()=>{
    const f=fixture(),payload={notificationDecision:{payloadHash:f.decision.payloadHash}},binding={...f.binding,jobPayloadHash:ruleEpisodeHash(payload)},
      issued=await f.strategy.prepareCurrent(f.cut,Date.now()),{operation,seal}=f.strategy.prepareProvider(issued,binding);
    const engine=new ConfiguredProviderExecution({models:{[RESPONSE_POLICY_MODEL]:{}},model:jest.fn(()=>({}))} as unknown as Connection,{} as never,{} as never,{} as never,{} as PreparedPolicyOperation,f.strategy);
    const raw={_id:binding.jobId,tenantId:binding.tenantId,claimToken:binding.claimToken,providerRequestKey:binding.providerRequestKey,payload};
    // Fixture boundary: emulate the private active capability after begin; this unit test does not exercise that Mongo transaction.
    const cap={operation,binding,cutSeal:seal,current:{cut:f.cut},recipient:recipient(),pin:{validUntil:Date.now()+5000},used:true,began:true,returned:false,physicalInvoked:false};
    Reflect.get(engine,'active').set(ruleEpisodeHash([raw.tenantId,String(raw._id),raw.claimToken]),cap);
    expect(()=>engine.beforeProviderCall(raw as never)).not.toThrow();expect(cap.physicalInvoked).toBe(true);
    expect(()=>engine.beforeProviderCall(raw as never)).toThrow('notification_provider_execution_unavailable');
    cap.physicalInvoked=false;expect(()=>engine.beforeProviderCall({...raw,payload:{changed:true}} as never)).toThrow('notification_provider_execution_unavailable');
  });
});
