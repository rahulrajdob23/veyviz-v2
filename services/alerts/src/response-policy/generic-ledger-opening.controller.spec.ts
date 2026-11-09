import {GenericLedgerOpeningController,GenericLedgerFactController} from './generic-ledger-opening.controller';
import {policyHash} from './response-policy.contract';

describe('generic Ledger opening private owner transport',()=>{
  it('requires the dedicated credential and strict scoped input before touching the owner',async()=>{
    const opening={sourceKind:'generic_alert',incidentId:'incident',siteId:'site',registryId:'camera',openingAlertId:'event',sourceEventId:'event',
      sourceActionableId:'SOURCE',sourceActionableHash:'a'.repeat(64),admissionDigest:'b'.repeat(64),catalogBindingDigest:'c'.repeat(64)};
    const result={version:1,tenantId:'tenant',workspaceGeneration:2,opening,evidence:{available:false,reason:'source_media_unavailable'},display:{typeKey:'custom.type',typeLabel:'Stored custom label',
      category:'operational',severity:'medium',occurredAtMs:1000,receivedAtMs:2000,timeAssurance:'unverified'}};
    const owner={resolve:jest.fn(async()=>result)},authority={authorizeLedgerFact:jest.fn((token:string)=>{if(token!=='dedicated')throw Error('dedicated authority required');})};
    const subject=new GenericLedgerOpeningController(owner as never,authority as never);
    const request={tenantId:'tenant',internalToken:'dedicated',body:{incidentId:'incident',sourceActionableId:'SOURCE',allowedCameraIds:['camera']}};
    await expect(subject.resolve(request)).resolves.toEqual(result);
    expect(owner.resolve).toHaveBeenCalledWith({tenantId:'tenant',...request.body});
    owner.resolve.mockResolvedValueOnce({...result,tenantId:'other'});
    await expect(subject.resolve(request)).rejects.toThrow('generic_incident_opening_unavailable');owner.resolve.mockClear();
    await expect(subject.resolve({...request,internalToken:'general-service-token'})).rejects.toThrow('dedicated authority required');
    for(const invalid of [null,{...request,unexpected:true},{...request,body:{...request.body,allowedCameraIds:[]}},
      {...request,body:{...request.body,sourceEventId:'caller-invented'}}])await expect(subject.resolve(invalid)).rejects.toThrow('Invalid generic Ledger opening request');
    expect(owner.resolve).not.toHaveBeenCalled();
  });
  it('rejects an owner response that invents rule-episode identity',async()=>{
    const subject=new GenericLedgerOpeningController({resolve:async()=>({version:1,tenantId:'tenant',workspaceGeneration:1,opening:{ruleId:'invented'}})} as never,
      {authorizeLedgerFact:()=>undefined} as never);
    await expect(subject.resolve({tenantId:'tenant',internalToken:'dedicated',body:{incidentId:'incident',sourceActionableId:'SOURCE',allowedCameraIds:['camera']}})).rejects.toThrow();
  });
  it('accepts only a dedicated, scope-bound transition and matching owner receipt',async()=>{
    const opening={sourceKind:'generic_alert',incidentId:'incident',siteId:'site',registryId:'camera',openingAlertId:'event',sourceEventId:'event',
      sourceActionableId:'SOURCE',sourceActionableHash:'a'.repeat(64),admissionDigest:'b'.repeat(64),catalogBindingDigest:'c'.repeat(64)};
    const body={tenantId:'tenant',factId:'fact',eventId:'ledger-event',incidentId:'incident',cameraId:'camera',registryId:'camera',opening,
      sourceEventIds:['event'],taskVersion:2,actorId:'staff',occurredAt:2000,eventType:'operations.ledger.task.transition.v1',action:'assign',
      evidenceRefs:{},taskTransition:{taskCycleId:'cycle',commandId:'command'}};
    const receipt={version:1,accepted:true,tenantId:'tenant',factId:'fact',eventId:'ledger-event',incidentId:'incident',
      taskTransition:body.taskTransition,bodyHash:policyHash(body),journalRevision:3};
    const owner={accept:jest.fn(async()=>receipt)},authority={authorizeLedgerFact:jest.fn((token:string)=>{if(token!=='dedicated')throw Error('dedicated authority required');})};
    const subject=new GenericLedgerFactController(owner as never,authority as never),request={tenantId:'tenant',internalToken:'dedicated',body};
    await expect(subject.accept(request)).resolves.toEqual(receipt);
    owner.accept.mockResolvedValueOnce({...receipt,bodyHash:'d'.repeat(64)});
    await expect(subject.accept(request)).rejects.toThrow('generic_ledger_fact_receipt_unavailable');owner.accept.mockClear();
    await expect(subject.accept({...request,internalToken:'general-service-token'})).rejects.toThrow('dedicated authority required');
    await expect(subject.accept({...request,tenantId:'other'})).rejects.toThrow('Invalid generic Ledger fact');
    expect(owner.accept).not.toHaveBeenCalled();
  });
});
