// Cloud-only owner transaction/admission fixtures. No provider adapter/send, real contact, template or mobile execution.
import {createConnection,type Connection} from 'mongoose';
import {randomUUID} from 'node:crypto';
import {MongoResponsePolicyStore,RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema} from '../response-policy/response-policy.store';
import {DeliveryJobEntity,DeliveryJobSchema} from '../models/delivery-job.model';
import {DeliveryAttemptEntity,DeliveryAttemptSchema} from '../models/delivery-attempt.model';
import {DeliveryOutboxService} from '../services/delivery-outbox.service';
import {toCustomerDeliveryState} from '@veyviz/shared/dist/domain/delivery-outbox';
import {MongoNotificationDecisionStore} from './notification-decisions.store';
import {NotificationDecisionsService} from './notification-decisions.service';
import {FixturePorts,trigger,actionable,sourceActionable,closed,recipient,T0} from './notification-decisions.test-fixtures';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {reasonFact,type NotificationDeliveryOutbox,type NotificationStore,type NotificationReason} from './notification-decisions.contract';

const uri=process.env.ALERTS_INTEGRATION_MONGO_URI;
(uri?describe:describe.skip)('REAL Mongo I4a decisions (fixture authority/dispatch guard, no actual provider proof)',()=>{
  let connection:Connection,store:MongoNotificationDecisionStore,sources:MongoResponsePolicyStore,outbox:DeliveryOutboxService,ports:FixturePorts,service:NotificationDecisionsService;
  const dbName=`i4a_decisions_${randomUUID().replaceAll('-','')}`,model=(name:string)=>connection.model<Record<string,any>>(name);
  let enqueueCalls=0,loseOwnerReply=false;
  const delivery:NotificationDeliveryOutbox={lookupIntent:async request=>{
    const job=await connection.model<DeliveryJobEntity>(DeliveryJobEntity.name)
      .findOne({tenantId:request.tenantId,sourceDomain:'alerts',sourceId:request.decisionKey}).lean().exec();
    if(!job)return null;const binding=job.payload?.notificationDecision;
    if(!binding||typeof binding!=='object'||Array.isArray(binding)||
      !('occurrenceId' in binding)||typeof binding.occurrenceId!=='string'||
      !('recipientKey' in binding)||typeof binding.recipientKey!=='string'||
      !('payloadHash' in binding)||typeof binding.payloadHash!=='string')throw new Error('fixture_native_job_binding_unavailable');
    return {version:1,tenantId:job.tenantId,decisionKey:request.decisionKey,occurrenceId:binding.occurrenceId,recipientKey:binding.recipientKey,
      channel:job.channel,payloadHash:binding.payloadHash,jobId:job._id.toString(),dispatchAuthorizationVersion:1,
      state:toCustomerDeliveryState(job),providerAcceptance:job.providerAcceptanceState};
  },enqueueIntent:async request=>{
    enqueueCalls++;
    // Existing actual durable enqueue path only; never enqueueAndSend/registerAdapter/onModuleInit.
    await (outbox as any).enqueue({tenantId:request.decision.tenantId,sourceDomain:'alerts',sourceId:request.decision.key,
      recipient:request.decision.channel==='email'?'qa-only@example.invalid':'15550000001',channel:request.decision.channel,
      provider:request.decision.channel==='email'?'smtp':'twilio',idempotencyKey:request.decision.key,
      payload:{notificationDecision:{occurrenceId:request.decision.occurrenceId,recipientKey:request.decision.recipientKey,payloadHash:request.decision.payloadHash}}},new Date());
    if(loseOwnerReply){loseOwnerReply=false;throw new Error('fixture lost reply after actual durable owner admission');}
    return delivery.lookupIntent({tenantId:request.decision.tenantId,decisionKey:request.decision.key});
  },cancelIfQueued:async request=>{
    const result=await model(DeliveryJobEntity.name).updateOne({tenantId:request.tenantId,sourceId:request.decisionKey,
      status:{$in:['queued','retry_scheduled']},providerAcceptanceState:'not_started'},{$set:{status:'retry_dead',failureReason:'fixture_current_scope_revoked'}});
    if(result.matchedCount)return 'cancelled';
    return await model(DeliveryJobEntity.name).exists({tenantId:request.tenantId,sourceId:request.decisionKey})?'already_started':'cancelled';
  }};
  const capture=async(source=trigger(),ids=['group-start','person-down'],at=T0)=>{
    const reasons:NotificationReason[]=ids.map(id=>({id,sourceActionable:sourceActionable(source,id==='group-start'?'group_open':'exact_type',at,
      ids.includes('person-down')?'person_down':'motion')}));ports.cuts.set(source.causalActionId,closed(source,reasons));
    for(const reason of reasons){
      const fact=reasonFact(reason),sourceFact='contractVersion' in fact;
      const policyId=sourceFact?`source-actionable:${ruleEpisodeHash([fact.registryId,fact.eventId])}`:fact.policyId;
      await sources.transaction(fact.tenantId,policyId,async tx=>{
        await tx.append(sourceFact?'source-actionable':'actionable',fact.id,fact);
        await service.captureInSession(tx.session!,fact,source);return true;
      });
    }
    return source;
  };
  const decisions=()=>model(RESPONSE_POLICY_MODEL).find({kind:'i4.decision'}).lean();
  beforeAll(async()=>{
    connection=await createConnection(uri!,{dbName}).asPromise();
    const hello=await connection.db!.admin().command({hello:1});if(!hello.setName&&hello.msg!=='isdbgrid')throw new Error('I4a requires transactional Mongo');
    await connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema).init();
    await connection.model(DeliveryJobEntity.name,DeliveryJobSchema).init();await connection.model(DeliveryAttemptEntity.name,DeliveryAttemptSchema).init();
    store=new MongoNotificationDecisionStore(connection);sources=new MongoResponsePolicyStore(connection);
    outbox=new DeliveryOutboxService(model(DeliveryJobEntity.name) as never,model(DeliveryAttemptEntity.name) as never);
  },30000);
  beforeEach(async()=>{
    for(const value of Object.values(connection.models))await value.deleteMany({});
    ports=new FixturePorts();enqueueCalls=0;loseOwnerReply=false;service=new NotificationDecisionsService(store,ports.authority,ports.recipientOwner,delivery);
  });
  afterAll(async()=>{await connection?.close();});

  it('copersists original actionable and trigger/intent on the same session, rolling both back on intent failure',async()=>{
    const source=trigger(),fact=actionable('atomic-actionable');
    const failedStore:NotificationStore={transaction:store.transaction.bind(store),inSession:(tenant,id,session,work)=>store.inSession(tenant,id,session,tx=>work({...tx,
      put:async(kind,key,data)=>{if(kind==='i4.intent')throw new Error('fixture fault before routing intent');await tx.put(kind,key,data);}}))};
    const failed=new NotificationDecisionsService(failedStore,ports.authority,ports.recipientOwner,delivery);
    await expect(sources.transaction(fact.tenantId,fact.policyId,async tx=>{await tx.append('actionable',fact.id,fact);await failed.captureInSession(tx.session!,fact,source);return true;})).rejects.toThrow('fixture fault');
    expect(await model(RESPONSE_POLICY_MODEL).countDocuments({kind:{$in:['actionable','i4.trigger','i4.intent']}})).toBe(0);
    expect(await model(DeliveryJobEntity.name).countDocuments()).toBe(0);
  });
  it('one opening with two eligible reasons yields one unique native owner job after concurrency/restart/lost reply',async()=>{
    const source=await capture();await Promise.all([service.resolve(source),service.resolve(source)]);
    expect((await decisions())).toHaveLength(1);loseOwnerReply=true;await service.dispatch(source);
    const cold=new NotificationDecisionsService(new MongoNotificationDecisionStore(connection),ports.authority,ports.recipientOwner,delivery);
    await cold.dispatch(source);await cold.resolve(source);await cold.dispatch(source);
    expect(await model(DeliveryJobEntity.name).countDocuments()).toBe(1);expect(enqueueCalls).toBe(1);
    expect((await decisions())[0].data).toMatchObject({payload:{reasonIds:['group-start','person-down']},status:'queued'});
    expect(await model(DeliveryAttemptEntity.name).countDocuments()).toBe(0);
  });
  it('person-down only gives0 for group start then1 later; subscribing both opening and later distinct event gives2',async()=>{
    ports.recipients=[recipient(['person-down'])];const opening=await capture(trigger('event-opening-1'),['group-start']);
    await service.resolve(opening);await service.dispatch(opening);expect(await model(DeliveryJobEntity.name).countDocuments()).toBe(0);
    const later=await capture(trigger('event-persondown-2'),['person-down'],T0+480000);await service.resolve(later);await service.dispatch(later);
    expect(await model(DeliveryJobEntity.name).countDocuments()).toBe(1);
    ports.recipients=[recipient(['group-start','person-down'])];
    const bothOpening=await capture(trigger('other-opening-3'),['group-start']);await service.resolve(bothOpening);await service.dispatch(bothOpening);
    expect(await model(DeliveryJobEntity.name).countDocuments()).toBe(2);
    expect((await decisions()).filter(row=>row.data.status==='queued').map(row=>row.data.payload.occurredAt).sort()).toEqual([T0,T0+480000]);
  });
  it('source withdrawal or opt-out while queued reaches no provider attempt and preserves auditable original job identity',async()=>{
    const source=await capture();await service.resolve(source);await service.dispatch(source);const first=await model(DeliveryJobEntity.name).findOne({}).lean();
    ports.revoked=true;await service.dispatch(source);
    expect((await decisions())[0].data.status).toBe('suppressed');expect(await model(DeliveryAttemptEntity.name).countDocuments()).toBe(0);
    expect(await model(DeliveryJobEntity.name).findById(first!._id).lean()).toMatchObject({status:'retry_dead',providerRequestKey:first!.providerRequestKey});
    expect(enqueueCalls).toBe(1);
  });
  it('actual persisted provider uncertainty remainsUnknown across cold reconstruction without another admission or staff acknowledgement',async()=>{
    const source=await capture();await service.resolve(source);await service.dispatch(source);
    await model(DeliveryJobEntity.name).updateOne({},{$set:{status:'retry_dead',providerAcceptanceState:'indeterminate',deliveryState:'indeterminate'}});
    const cold=new NotificationDecisionsService(new MongoNotificationDecisionStore(connection),ports.authority,ports.recipientOwner,delivery);
    await cold.dispatch(source);await cold.dispatch(source);
    expect((await decisions())[0].data).toMatchObject({status:'unknown',providerAcceptance:'indeterminate'});
    expect((await decisions())[0].data.staffAcknowledgedAt).toBeUndefined();expect(enqueueCalls).toBe(1);expect(await model(DeliveryAttemptEntity.name).countDocuments()).toBe(0);
  });
  it('wrong tenant/foreign owner session and a missing closed cut have zero jobs, no guessed routing and no customer effect',async()=>{
    await expect(service.captureInSession({} as never,{...actionable('foreign'),tenantId:'other'},trigger())).rejects.toThrow('scope');
    const source=await capture();ports.cuts.clear();expect((await service.resolve(source)).status).toBe('held');
    expect(await model(DeliveryJobEntity.name).countDocuments()).toBe(0);
    const other=await createConnection(uri!,{dbName:`i4a_foreign_${randomUUID().replaceAll('-','')}`}).asPromise(),session=await other.startSession();
    try{await session.withTransaction(async()=>{await expect(service.captureInSession(session,actionable('foreign-session'),source)).rejects.toThrow('same_owner_session');});}
    finally{await session.endSession();await other.close();}
    expect(await model(DeliveryJobEntity.name).countDocuments()).toBe(0);expect(await model(DeliveryAttemptEntity.name).countDocuments()).toBe(0);
  });
});
