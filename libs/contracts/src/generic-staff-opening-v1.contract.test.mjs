import test from 'node:test';
import assert from 'node:assert/strict';
import {ResolveGenericLedgerOpeningPayloadSchema as Request,ResolveGenericLedgerOpeningResultSchema as Result,
  GENERIC_LEDGER_OPENING_COMMAND} from '../dist/generic-staff-opening-v1.js';

test('generic opening owner request and readback retain exact scoped identities',()=>{
  assert.equal(GENERIC_LEDGER_OPENING_COMMAND,'alerts.ledger.generic-task.opening.resolve.v1');
  const request={tenantId:'tenant',internalToken:'contract-fixture-only',body:{incidentId:'incident',sourceActionableId:'SOURCE',allowedCameraIds:['camera']}};
  assert.deepEqual(Request.parse(request),request);
  for(const body of [{...request.body,allowedCameraIds:[]},{...request.body,allowedCameraIds:['camera','camera']},
    {...request.body,sourceEventId:'caller-selected'}])assert.equal(Request.safeParse({...request,body}).success,false);
  const opening={sourceKind:'generic_alert',incidentId:'incident',siteId:'site',registryId:'camera',openingAlertId:'source',sourceEventId:'source',
    sourceActionableId:'SOURCE',sourceActionableHash:'a'.repeat(64),admissionDigest:'b'.repeat(64),catalogBindingDigest:'c'.repeat(64)};
  const display={typeKey:'customer.type',typeLabel:'Stored custom label',category:'operational',severity:'medium',
    occurredAtMs:1794182400000,receivedAtMs:1794182400500,timeAssurance:'unverified'};
  const result={version:1,tenantId:'tenant',workspaceGeneration:3,opening,display,
    evidence:{available:false,reason:'source_media_unavailable'}};
  assert.deepEqual(Result.parse(result),result);
  assert.equal(Result.safeParse({...result,opening:{...opening,ruleId:'invented'}}).success,false);
  assert.equal(Result.safeParse({...result,opening:{...opening,openingAlertId:'other'}}).success,false);
  assert.equal(Result.safeParse({...result,display:{...display,timeAssurance:'verified'}}).success,false);
  const key='tenants/tenant/alerts/source/snapshot.jpg';
  assert.deepEqual(Result.parse({...result,evidence:{available:true,refs:{snapshotObjectId:key}}}).evidence,
    {available:true,refs:{snapshotObjectId:key}});
  for(const snapshotObjectId of ['', 'https://media.example/image.jpg','tenants/other/alerts/source/snapshot.jpg',
    'tenants/tenant/alerts/other/snapshot.jpg','tenants/tenant/alerts/source/../other.jpg',
    'tenants/tenant/alerts/source/%2e%2e/other.jpg','x'.repeat(241)])
    assert.equal(Result.safeParse({...result,evidence:{available:true,refs:{snapshotObjectId}}}).success,false);
  for(const evidence of [undefined,{available:true,refs:{}},{available:false},
    {available:true,refs:{snapshotObjectId:key,recordingId:'invented'}}])
    assert.equal(Result.safeParse({...result,evidence}).success,false);
});
