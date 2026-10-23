import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
const require = createRequire(import.meta.url);
const { MobileNotificationSourceEventSchema, MobileV1AnalyticsSectionSchema } = require('../dist/mobile-v1.js');
const { MobileAlertListItemSchema } = require('../dist/mobile-v1-p0.js');

test('metadata-only mobile facts retain configured labels and positive replay; old facts remain valid', () => {
  const legacy = {eventId:'e1',eventType:'alerts.alert.created',sourceDomain:'alerts',resourceType:'alert',
    resourceId:'a1',cameraId:'c1',alertType:'ai_rule_restricted_presence',severity:'high',
    occurredAt:'2026-10-20T08:41:00.000Z'};
  assert.equal(MobileNotificationSourceEventSchema.parse(legacy).alertType,legacy.alertType);
  const value = MobileNotificationSourceEventSchema.parse({...legacy,typeLabel:'custom_key',testReplay:true});
  assert.equal(value.typeLabel,'custom_key');
  assert.equal(value.testReplay,true);
  assert.equal(MobileNotificationSourceEventSchema.safeParse({...legacy,providerToken:'secret'}).success,false);
});

test('mobile presentation additions are optional and survive strict schema serialization', () => {
  assert.ok(MobileAlertListItemSchema.shape.typeLabel.isOptional());
  assert.ok(MobileAlertListItemSchema.shape.testReplay.isOptional());
  const value = MobileV1AnalyticsSectionSchema.parse({status:'available',metrics:[{key:'custom',label:'configured_metric',value:1}],
    buckets:[{key:'custom',label:'configured_bucket',value:1}]});
  assert.equal(value.metrics[0].label,'configured_metric');
  assert.equal(value.buckets[0].label,'configured_bucket');
});
