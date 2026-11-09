import test from 'node:test';
import assert from 'node:assert/strict';
import {OperationsLedgerEventSchema as Event} from '../../dist/domain/operations-ledger.js';

const base={id:'event',tenantId:'tenant',siteId:'site',title:'Configured response',plainLanguageIssue:'Committed custom event',
  limitation:'Source time is producer reported',status:'open',occurredAt:'2026-11-09T00:00:00.000Z',cameraId:'camera',
  registryId:'camera',evidenceHealth:{status:'warning',reasons:[],message:'Retained event evidence'},financialBasisStatus:'not_configured',
  sourceEventIds:['source'],lastUpdatedAt:'2026-11-09T00:00:00.000Z'};
const source={incidentId:'incident',openingAlertId:'source',sourceEventId:'source',sourceActionableId:'SOURCE',
  sourceActionableHash:'a'.repeat(64),admissionDigest:'b'.repeat(64),catalogBindingDigest:'c'.repeat(64)};

test('legacy Operations events retain their required rule and area identity',()=>{
  const legacy={...base,areaId:'area',ruleId:'rule',rulePackId:'restricted_area_presence'};
  assert.equal(Event.safeParse(legacy).success,true);
  for(const field of ['areaId','ruleId','rulePackId']){const invalid={...legacy};delete invalid[field];assert.equal(Event.safeParse(invalid).success,false);}
  assert.equal(Event.safeParse({...legacy,sourceKind:'generic_alert',genericSource:source}).success,false);
});

test('generic Alert projections preserve real source identity without fabricated Operations fields',()=>{
  const generic={...base,sourceKind:'generic_alert',genericSource:source,sourceTimeAssurance:'unverified',sourceReceivedAt:'2026-11-09T00:00:01.000Z'};
  assert.deepEqual(Event.parse(generic).genericSource,source);
  for(const field of ['areaId','ruleId','rulePackId'])assert.equal(Event.safeParse({...generic,[field]:'invented'}).success,false);
  for(const invalid of [{...generic,registryId:'other'}, {...generic,sourceEventIds:['other']},
    {...generic,genericSource:{...source,openingAlertId:'other'}}, {...generic,genericSource:{...source,admissionDigest:'invalid'}},
    {...generic,genericSource:{...source,ruleId:'invented'}}])assert.equal(Event.safeParse(invalid).success,false);
});
