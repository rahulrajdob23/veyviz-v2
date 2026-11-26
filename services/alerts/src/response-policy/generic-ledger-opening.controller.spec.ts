import {mkdtempSync,rmdirSync,unlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {signTicketingOpenReadV3,TICKETING_OPEN_RESERVATION_V3} from '@veyviz/contracts/dist/ticketing-open-reservation-v3';
import {GenericLedgerOpeningController,GenericLedgerFactController} from './generic-ledger-opening.controller';
import {policyHash} from './response-policy.contract';

describe('generic Ledger opening private owner transport',()=>{
  it('requires the private reverse purpose and fails closed without current reservation authority',async()=>{
    const dir=mkdtempSync(join(tmpdir(),'ticketing-reverse-'));
    const path=join(dir,'pair-key');
    const key='fixture-only-ledger-alerts-key';
    writeFileSync(path,key,{mode:0o600});
    const env=jest.replaceProperty(process,'env',{...process.env,TICKETING_GROUP_ROUTING_ENABLED:'true',
      ALERTS_TICKETING_TLS_PORT:'7442', TICKETING_GROUP_ROUTING_TENANTS:'tenant', LEDGER_FACT_INTERNAL_TOKEN_FILE:path});
    try{
      const lookup={tenantId:'tenant',siteId:'site',registryId:'camera',incidentId:'incident',
        sourceActionableId:'source',decisionId:'decision',decisionRevision:1,workspaceGeneration:5,
        reservationId:'reservation',reservationDigest:'a'.repeat(64)};
      const {readReservation,readOutcome}=TICKETING_OPEN_RESERVATION_V3;
      const proof=signTicketingOpenReadV3(readReservation.command,lookup,key);
      const unavailable={status:'unavailable',lookup};
      const owner={readCurrent:jest.fn(async()=>unavailable)};
      const subject=new GenericLedgerOpeningController({} as never,{} as never,owner as never);
      await expect(subject.resolveTicketingReservation(signTicketingOpenReadV3(readOutcome.command,lookup,key)))
        .rejects.toThrow('TICKETING_RESERVATION_READ_DENIED');
      expect(owner.readCurrent).not.toHaveBeenCalled();
      await expect(subject.resolveTicketingReservation(proof)).resolves.toEqual(unavailable);
      expect(owner.readCurrent).toHaveBeenCalledWith(lookup);
      await expect(new GenericLedgerOpeningController({} as never,{} as never).resolveTicketingReservation(proof)).resolves.toEqual(unavailable);
      process.env.ALERTS_TICKETING_TLS_PORT='7001';
      await expect(subject.resolveTicketingReservation(proof)).rejects.toThrow('TICKETING_RESERVATION_READ_DENIED');
      expect(owner.readCurrent).toHaveBeenCalledTimes(1);
    }finally{
      env.restore();
      unlinkSync(path);
      rmdirSync(dir);
    }
  });
  it('allows only the native read purpose and exact tenant through the dedicated listener', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ticketing-native-source-'));
    const path = join(dir, 'pair-key');
    const key = 'fixture-only-ledger-alerts-key';
    writeFileSync(path, key, { mode: 0o600 });
    const env = jest.replaceProperty(process, 'env', { ...process.env, TICKETING_GROUP_ROUTING_ENABLED: 'true',
      ALERTS_TICKETING_TLS_PORT: '7442', TICKETING_GROUP_ROUTING_TENANTS: 'tenant', LEDGER_FACT_INTERNAL_TOKEN_FILE: path });
    try {
      const decisionId = 'ticket-native-v3:' + 'a'.repeat(64);
      const lookup = { tenantId: 'tenant', siteId: 'site', registryId: 'camera', incidentId: 'incident',
        decisionId, sourceActionableId: decisionId, decisionRevision: 1, workspaceGeneration: 5,
        reservationId: 'reservation', reservationDigest: 'a'.repeat(64) };
      const source = { version: 1, tenantId: lookup.tenantId, workspaceGeneration: lookup.workspaceGeneration,
        opening: { sourceKind: 'generic_alert', incidentId: lookup.incidentId, siteId: lookup.siteId,
          registryId: lookup.registryId, openingAlertId: 'opening', sourceEventId: 'opening', sourceActionableId: decisionId,
          sourceActionableHash: 'a'.repeat(64), admissionDigest: 'b'.repeat(64), catalogBindingDigest: 'c'.repeat(64) },
        display: { typeKey: 'staff_help', typeLabel: 'Staff help', category: 'operational', severity: 'high',
          occurredAtMs: 1, receivedAtMs: 2, timeAssurance: 'unverified' },
        evidence: { available: false, reason: 'source_media_unavailable' },
      };
      const owner = { readNativeSource: jest.fn().mockResolvedValue(source) };
      const subject = new GenericLedgerOpeningController({} as never, {} as never, owner as never);
      const { readReservation, readNativeSource } = TICKETING_OPEN_RESERVATION_V3;
      const sign = (value = lookup) => signTicketingOpenReadV3(readNativeSource.command, value, key);
      for (const denied of [signTicketingOpenReadV3(readReservation.command, lookup, key),
        sign({ ...lookup, tenantId: 'foreign' }), sign({ ...lookup, sourceActionableId: 'wrong' })])
        await expect(subject.resolveTicketingNativeSource(denied)).rejects.toThrow('TICKETING_NATIVE_SOURCE_READ_DENIED');
      expect(owner.readNativeSource).not.toHaveBeenCalled();
      await expect(subject.resolveTicketingNativeSource(sign())).resolves.toEqual({ status: 'available', lookup, source });
      expect(owner.readNativeSource).toHaveBeenCalledWith(lookup);
      owner.readNativeSource.mockResolvedValueOnce({ ...source, workspaceGeneration: 6 });
      await expect(subject.resolveTicketingNativeSource(sign())).resolves.toEqual({ status: 'unavailable', lookup });
      process.env.ALERTS_TICKETING_TLS_PORT = '7001';
      await expect(subject.resolveTicketingNativeSource(sign())).rejects.toThrow('TICKETING_NATIVE_SOURCE_READ_DENIED');
    } finally {
      env.restore();
      unlinkSync(path);
      rmdirSync(dir);
    }
  });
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
