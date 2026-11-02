import {NotificationActionableAuthority} from './notification-actionable-authority';
import {actionable,sourceActionable,trigger,closed,T0} from './notification-decisions.test-fixtures';
import {actionableReference,type SourceActionableReference} from './notification-decisions.contract';

it('requires actual currentActionable readback for each exact immutable reference as well as a genuine causal-cut owner/fence',async()=>{
  const source=trigger(),fact=actionable('person-down'),cut=closed(source,[{id:'person-down',actionable:fact}]),refs=[actionableReference(fact)];
  expect(await new NotificationActionableAuthority().current(source,refs,T0)).toBeNull();
  const read=jest.fn().mockResolvedValue(null),fence={assertTriggerInSession:async()=>true,assertCutInSession:async()=>true};
  const authority=new NotificationActionableAuthority({currentActionable:read},{current:async()=>cut},fence);
  expect(await authority.current(source,refs,Date.now())).toBeNull();
  read.mockResolvedValue({...fact,tenantId:'other'});expect(await authority.current(source,refs,Date.now())).toBeNull();
  read.mockResolvedValue({...fact,policyRevision:2});expect(await authority.current(source,refs,Date.now())).toBeNull();
  read.mockResolvedValue(fact);expect(await authority.current(source,refs,Date.now())).toEqual(cut);
  expect(read).toHaveBeenLastCalledWith(fact.tenantId,fact.policyId,fact.id,expect.any(Number));
});

it('uses the separate genuine source owner for group/exact edges, without synthesizing I3 stages or routing revision0',async()=>{
  const source=trigger(),group=sourceActionable(source,'group_open'),specific=sourceActionable(source,'exact_type'),stage=actionable('real-i3-stage');
  const cut=closed(source,[{id:'group-start',sourceActionable:group},{id:'person-down',sourceActionable:specific},{id:'stage',actionable:stage}]);
  const refs=[group,specific,stage].map(actionableReference),read=jest.fn(async()=>stage),sourceRead=jest.fn(async(reference:SourceActionableReference)=>reference.id===group.id?group:specific);
  const fence={assertTriggerInSession:async()=>true,assertCutInSession:async()=>true};
  const missingSource=new NotificationActionableAuthority({currentActionable:read},{current:async()=>cut},fence);
  expect(await missingSource.current(source,refs,Date.now())).toBeNull();
  const authority=new NotificationActionableAuthority({currentActionable:read},{current:async()=>cut},fence,{current:sourceRead});
  expect(await authority.current(source,refs,Date.now())).toEqual(cut);expect(sourceRead).toHaveBeenCalledTimes(2);expect(read).toHaveBeenCalledTimes(1);
  sourceRead.mockImplementation(async reference=>({...((reference.id===group.id)?group:specific),routingRevision:0}));
  expect(await authority.current(source,refs,Date.now())).toBeNull();
});
