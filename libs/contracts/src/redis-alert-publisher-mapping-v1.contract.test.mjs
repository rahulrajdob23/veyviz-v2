import test from 'node:test';
import assert from 'node:assert/strict';
import {RedisAlertPublisherAssociationV1Schema,RedisAlertPublisherMappingRequestV1Schema,RedisAlertPublisherMappingResultV1Schema,
 RedisAlertPublisherAuthorizationIntentV1Schema,RedisAlertPublisherAuthorizationResultV1Schema} from '../dist/redis-alert-publisher-mapping-v1.js';

test('accepts only explicit owner-issued alert association and mapping-only result',()=>{
 const association={version:1,associationId:'association',serviceClientId:'client',producerGeneration:'gen_1',sourceStream:'analytics:stream'};
 assert.equal(RedisAlertPublisherAssociationV1Schema.safeParse(association).success,true);
 for(const patch of [{sourceStream:'analytics:footfall'},{producerGeneration:''},{actorId:'forged'}])assert.equal(RedisAlertPublisherAssociationV1Schema.safeParse({...association,...patch}).success,false);
 const data={tenantId:'tenant',brokerPublisherId:'broker',username:'redis_tenant_broker_writer',producerGeneration:'gen_1',sourceStream:'analytics:stream',sourceStreamKey:'tenant:tenant:publisher:redis_tenant_broker_writer:analytics:stream',serviceClientId:'client',associationId:'association',mappingRevision:'a'.repeat(64),publisherStatus:'active',disposition:'mapping_only',runtimeAvailable:false};
 assert.equal(RedisAlertPublisherMappingResultV1Schema.safeParse({data}).success,true);
 for(const patch of [{runtimeAvailable:true},{disposition:'authorized'},{cameraAdmission:'forged'}])assert.equal(RedisAlertPublisherMappingResultV1Schema.safeParse({data:{...data,...patch}}).success,false);
 assert.equal(RedisAlertPublisherMappingRequestV1Schema.safeParse({tenantId:'tenant',brokerPublisherId:'broker',producerGeneration:'gen_1',sourceStreamKey:data.sourceStreamKey,internalToken:'internal'}).success,true);
 assert.equal(RedisAlertPublisherMappingRequestV1Schema.safeParse({tenantId:'tenant',brokerPublisherId:'broker',producerGeneration:'gen_1',sourceStreamKey:data.sourceStreamKey,internalToken:'internal',serviceClientId:'forged'}).success,false);
});

test('binds mapping authorization to a strict owner query and a human-only mapping-only result',()=>{
 const intent={version:1,nonce:'8bb60768-4548-48e0-88a0-27a19a507e03',operation:'attach',tenantId:'tenant',
  publisherId:'publisher',producerGeneration:'generation',serviceClientId:'client',bodyHash:'a'.repeat(64)};
 assert.equal(RedisAlertPublisherAuthorizationIntentV1Schema.safeParse(intent).success,true);
 assert.equal(RedisAlertPublisherAuthorizationIntentV1Schema.safeParse({...intent,operation:'create'}).success,true);
 for(const patch of [{nonce:'reused'},{operation:'delete'},{producerGeneration:''},{bodyHash:'a'.repeat(63)},
  {tenantId:' tenant'},{actorId:'forged'},{authorization:'Bearer private'}])
  assert.equal(RedisAlertPublisherAuthorizationIntentV1Schema.safeParse({...intent,...patch}).success,false);
 const result={version:1,intent,principalType:'user',actorId:'actor',permission:'topology.service_identity.configure',
  authorizedAt:'2026-11-08T00:00:00.000Z',disposition:'mapping_only',runtimeAvailable:false};
 assert.equal(RedisAlertPublisherAuthorizationResultV1Schema.safeParse(result).success,true);
 for(const patch of [{principalType:'client'},{actorId:''},{permission:'alerts.ingest.write'},{authorizedAt:'later'},
  {runtimeAvailable:true},{authorization:'Bearer private'},{intent:{...intent,permission:'forged'}}])
  assert.equal(RedisAlertPublisherAuthorizationResultV1Schema.safeParse({...result,...patch}).success,false);
});
