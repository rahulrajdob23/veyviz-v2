import {randomUUID} from 'node:crypto';
import type {Connection,ClientSession} from 'mongoose';
import {NotificationRoutingEntity,NotificationRoutingSchema} from '../models/notification-routing.model';
import {AlertTypeEntity,AlertTypeSchema} from '../models/alert-type.model';
import {DeliveryAttemptEntity,DeliveryAttemptSchema} from '../models/delivery-attempt.model';
import {DeliveryJobEntity} from '../models/delivery-job.model';
import {NotificationRoutingService} from '../services/notification-routing.service';
import {DeliveryOutboxService} from '../services/delivery-outbox.service';

export async function registerNativeRoutingFixture(connection:Connection){
  await connection.model(NotificationRoutingEntity.name,NotificationRoutingSchema).init();
  await connection.model(AlertTypeEntity.name,AlertTypeSchema).init();
  await connection.model(DeliveryAttemptEntity.name,DeliveryAttemptSchema).init();
}
export async function seedNativeRoutingFixture(connection:Connection){
  const routing=new NotificationRoutingService(connection.model(NotificationRoutingEntity.name) as never,connection.model(AlertTypeEntity.name) as never);
  await routing.setSettings('tenant-a',{recipients:[{id:'recipient-a',contact:'qa-only@example.invalid',label:'Fixture recipient',channel:'email'}]});
  const current=await routing.readVersioned('tenant-a');if(!current)throw new Error('fixture_routing_unavailable');
  await routing.setI4Binding('tenant-a',{recipientId:'recipient-a',principalId:'fixture-principal',consent:'opted_in',expectedRevision:current.routingRevision,commandId:randomUUID()},'fixture-admin');
  const book=await routing.readVersioned('tenant-a');if(!book)throw new Error('fixture_routing_unavailable');
  return {recipientRef:'fixture-principal',authorityRef:book.routingAuthorityRef,revision:book.routingRevision};
}
/** Calls the actual durable owner; never starts its scheduler or registers a provider. */
export async function enqueueNativeRoutingFixture(connection:Connection,session:ClientSession,key:string,occurrence:string,registryIds:string[]){
  const routing=new NotificationRoutingService(connection.model(NotificationRoutingEntity.name) as never,connection.model(AlertTypeEntity.name) as never),book=await routing.readVersioned('tenant-a');
  if(!book)throw new Error('fixture_routing_unavailable');
  const outbox=new DeliveryOutboxService(connection.model(DeliveryJobEntity.name) as never,connection.model(DeliveryAttemptEntity.name) as never);
  return outbox.enqueueI4IntentInSession({tenantId:'tenant-a',sourceDomain:'alerts',sourceId:key,idempotencyKey:key,recipient:'qa-only@example.invalid',
    recipientLabel:'Fixture recipient',channel:'email',provider:'smtp',payload:{notificationDecision:{occurrenceId:occurrence,recipientKey:'recipient-a',payloadHash:'b'.repeat(64)}}},
    {version:1,decisionKey:key,recipientId:'recipient-a',principalId:'fixture-principal',routingRevision:book.routingRevision,registryIds},session);
}
