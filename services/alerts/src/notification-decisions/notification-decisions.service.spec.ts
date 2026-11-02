import {NotificationDecisionsService} from './notification-decisions.service';
import {FixturePorts,MemoryNotificationStore,trigger,actionable,sourceActionable,closed,recipient,T0} from './notification-decisions.test-fixtures';
import {occurrenceId,reasonFact,type NotificationDecision,type NotificationReason} from './notification-decisions.contract';

async function capture(service:NotificationDecisionsService,ports:FixturePorts,source=trigger(),ids=['group-start'],at=T0){
  const reasons:NotificationReason[]=ids.map(id=>source.kind==='source_event'?
    {id,sourceActionable:sourceActionable(source,id==='group-start'?'group_open':'exact_type',at,ids.includes('person-down')?'person_down':'motion')}:
    {id,actionable:actionable(`${source.causalActionId}-${id}`,source.kind==='reminder'?'reminder':'stage',at)});
  ports.cuts.set(source.causalActionId,closed(source,reasons));
  for(const reason of reasons)await service.captureInSession({} as never,reasonFact(reason),source);
  return source;
}
it('person-down only suppresses generic group start, delivers a later actual matching occurrence, and coalesces overlap before admission',async()=>{
  const store=new MemoryNotificationStore(),ports=new FixturePorts();ports.recipients=[recipient(['person-down'])];
  const service=new NotificationDecisionsService(store,ports.authority,ports.recipientOwner,ports.delivery);
  const opening=await capture(service,ports,trigger('opening-event-1'),['group-start']);await service.resolve(opening);await service.dispatch(opening);expect(ports.created).toBe(0);
  const later=await capture(service,ports,trigger('later-person-down-event-2'),['person-down'],T0+480000);await service.resolve(later);await service.dispatch(later);expect(ports.created).toBe(1);
  ports.recipients=[recipient(['group-start','person-down'])];
  const overlap=await capture(service,ports,trigger('both-on-opening'),['group-start','person-down']);await service.resolve(overlap);await service.dispatch(overlap);
  expect(ports.created).toBe(2);
  expect(store.values<NotificationDecision>('i4.decision').find(row=>row.occurrenceId===occurrenceId(overlap))?.payload.reasonIds).toEqual(['group-start','person-down']);
});
it('subscribed10:00 opening and distinct10:08 person-down make2; exact replay and restart preserve keys/jobs',async()=>{
  const store=new MemoryNotificationStore(),ports=new FixturePorts(),service=new NotificationDecisionsService(store,ports.authority,ports.recipientOwner,ports.delivery);
  const a=await capture(service,ports,trigger('opening-event-1'),['group-start']),b=await capture(service,ports,trigger('later-person-down-event-2'),['person-down'],T0+480000);
  for(const source of [a,b]){await service.resolve(source);await service.dispatch(source);}
  expect(ports.created).toBe(2);const original=[...ports.jobs.keys()].sort();
  expect(store.values<NotificationDecision>('i4.decision').map(row=>row.payload.occurredAt).sort()).toEqual([T0,T0+480000]);
  const restarted=new NotificationDecisionsService(store,ports.authority,ports.recipientOwner,ports.delivery);
  for(const source of [a,b]){await restarted.resolve(source);await restarted.dispatch(source);await restarted.dispatch(source);}
  expect(ports.created).toBe(2);expect([...ports.jobs.keys()].sort()).toEqual(original);
});
it('one requested occurrence can use two selected nonmobile channels and an independently configured deterministic reminder',async()=>{
  const store=new MemoryNotificationStore(),ports=new FixturePorts();ports.recipients=[recipient(['person-down'],'email'),recipient(['person-down'],'whatsapp')];
  const service=new NotificationDecisionsService(store,ports.authority,ports.recipientOwner,ports.delivery);
  const source=await capture(service,ports,trigger(),['person-down']);await service.resolve(source);await service.dispatch(source);expect(ports.created).toBe(2);
  const reminder=await capture(service,ports,trigger('policy-case-generation-stage-due-ordinal1','reminder'),['person-down']);
  await service.resolve(reminder);await service.dispatch(reminder);expect(ports.created).toBe(4);
  await service.dispatch(reminder);expect(ports.created).toBe(4);
});
it('atomic route failure has no partial decisions; restore produces one; missing/incorrect closed cut never sends',async()=>{
  const store=new MemoryNotificationStore(),ports=new FixturePorts(),service=new NotificationDecisionsService(store,ports.authority,ports.recipientOwner,ports.delivery);
  const source=await capture(service,ports);store.failRoute=true;expect((await service.resolve(source)).status).toBe('held');
  expect(store.values('i4.decision')).toEqual([]);expect(store.values('i4.route')).toEqual([]);expect(ports.created).toBe(0);
  store.failRoute=false;ports.incomplete=true;expect((await service.resolve(source)).status).toBe('held');expect(ports.created).toBe(0);
  ports.incomplete=false;await service.resolve(source);await service.dispatch(source);expect(ports.created).toBe(1);
});
it('current opt-out/revocation while queued cancels without another admission; wrong tenant capture and missing authority are denied',async()=>{
  const store=new MemoryNotificationStore(),ports=new FixturePorts(),service=new NotificationDecisionsService(store,ports.authority,ports.recipientOwner,ports.delivery);
  await expect(service.captureInSession({} as never,{...actionable('foreign'),tenantId:'other'},trigger())).rejects.toThrow('scope');expect(store.rows.size).toBe(0);
  await expect(new NotificationDecisionsService(store).captureInSession({} as never,actionable('a'),trigger())).rejects.toThrow('authority');expect(store.rows.size).toBe(0);
  const source=await capture(service,ports);await service.resolve(source);await service.dispatch(source);ports.revoked=true;await service.dispatch(source);
  expect(ports.created).toBe(1);expect(store.values<NotificationDecision>('i4.decision')[0].status).toBe('suppressed');
  expect(ports.enqueueCalls).toBe(1);
});
it.each(['consent','optOut','typeEligible','severityEligible','purposeEligible','watchlistEligible','scopeEligible','quietHours'] as const)('preserves %s eligibility with zero intents',async gate=>{
  const store=new MemoryNotificationStore(),ports=new FixturePorts(),candidate=recipient();
  if(gate==='consent')candidate.consent='not_opted_in';else if(gate==='quietHours')candidate.quietHours='blocked';else if(gate==='optOut')candidate.optOut=true;else candidate[gate]=false;
  ports.recipients=[candidate];const service=new NotificationDecisionsService(store,ports.authority,ports.recipientOwner,ports.delivery);
  const source=await capture(service,ports);await service.resolve(source);await service.dispatch(source);expect(ports.created).toBe(0);expect(store.values('i4.route')).toEqual([]);
});
it('filters essential hidden reason scope, so visible reasons cannot disclose another hidden cause/severity',async()=>{
  const store=new MemoryNotificationStore(),ports=new FixturePorts(),service=new NotificationDecisionsService(store,ports.authority,ports.recipientOwner,ports.delivery),source=trigger();
  const visible={id:'person-down',actionable:actionable('visible')},hidden={id:'group-start',actionable:{...actionable('hidden'),registryIds:['camera-a','camera-hidden'],severity:'critical'}};
  ports.cuts.set(source.causalActionId,closed(source,[visible,hidden]));for(const reason of [visible,hidden])await service.captureInSession({} as never,reason.actionable,source);
  await service.resolve(source);await service.dispatch(source);
  const payload=store.values<NotificationDecision>('i4.decision')[0].payload;
  expect(payload.reasonIds).toEqual(['person-down']);expect(payload.registryIds).toEqual(['camera-a']);expect(payload.severity).toBe('high');
  expect(JSON.stringify(payload)).not.toContain('hidden');expect(ports.created).toBe(1);
});
it('provider acceptance timeout remains unknown/manual; replay never issues another enqueue and acceptance alone is not delivered',async()=>{
  const store=new MemoryNotificationStore(),ports=new FixturePorts(),service=new NotificationDecisionsService(store,ports.authority,ports.recipientOwner,ports.delivery);
  const source=await capture(service,ports);await service.resolve(source);await service.dispatch(source);
  const job=[...ports.jobs.values()][0];job.state='unknown';job.providerAcceptance='indeterminate';await service.dispatch(source);await service.dispatch(source);
  expect(store.values<NotificationDecision>('i4.decision')[0]).toMatchObject({status:'unknown',reason:'notification_manual_reconciliation_required'});expect(ports.enqueueCalls).toBe(1);
  job.state='submitted';job.providerAcceptance='accepted';await service.dispatch(source);
  expect(store.values<NotificationDecision>('i4.decision')[0].status).toBe('submitted');expect(store.values<NotificationDecision>('i4.decision')[0].staffAcknowledgedAt).toBeUndefined();
  job.state='delivered';await service.dispatch(source);
  expect(store.values<NotificationDecision>('i4.decision')[0].status).toBe('submitted'); // No authenticated callback proof.
  job.callbackProof={ownerRef:'fixture-stored-callback',callbackKeyId:'fixture-key',authenticated:true,state:'delivered',occurredAt:Date.now()};
  await service.dispatch(source);expect(store.values<NotificationDecision>('i4.decision')[0].status).toBe('delivered');
});

it('waits for every captured original reason reference and the exact closed owner cut, never a caller collectionComplete flag',async()=>{
  const store=new MemoryNotificationStore(),ports=new FixturePorts(),service=new NotificationDecisionsService(store,ports.authority,ports.recipientOwner,ports.delivery),source=trigger();
  const reasons=[{id:'group-start',actionable:actionable('group')},{id:'person-down',actionable:actionable('specific')}];
  ports.cuts.set(source.causalActionId,closed(source,reasons));await service.captureInSession({} as never,reasons[0].actionable,source);
  expect((await service.resolve(source)).status).toBe('held');expect(store.values('i4.route')).toEqual([]);
  await service.captureInSession({} as never,reasons[1].actionable,source);
  const good=ports.cuts.get(source.causalActionId)!;
  ports.cuts.set(source.causalActionId,{...good,collectionComplete:true} as typeof good);
  expect((await service.resolve(source)).status).toBe('held');expect(ports.created).toBe(0);
  ports.cuts.set(source.causalActionId,good);await service.resolve(source);await service.dispatch(source);
  expect(ports.created).toBe(1);expect(store.values<NotificationDecision>('i4.decision')[0].payload.reasonIds).toHaveLength(2);
});

it('missing actual enqueue-only provider owner remains held after eligible durable routing, with no fallback notify',async()=>{
  const store=new MemoryNotificationStore(),ports=new FixturePorts(),service=new NotificationDecisionsService(store,ports.authority,ports.recipientOwner);
  const source=await capture(service,ports);await service.resolve(source);await service.dispatch(source);
  expect(ports.created).toBe(0);expect(store.values<NotificationDecision>('i4.decision')[0]).toMatchObject({status:'held',reason:'notification_dispatch_owner_unavailable'});
});
