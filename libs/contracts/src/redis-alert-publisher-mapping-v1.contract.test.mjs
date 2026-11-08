import test from 'node:test';
import assert from 'node:assert/strict';
import {RedisAlertPublisherAssociationV1Schema,RedisAlertPublisherMappingRequestV1Schema,RedisAlertPublisherMappingResultV1Schema} from '../dist/redis-alert-publisher-mapping-v1.js';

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