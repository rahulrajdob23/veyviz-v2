import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),c=require('../dist/measurement-current-output-v1.js');

test('current-output wire reports scoped evidence without accepting extra or ambiguous fields',()=>{
 const result={data:{version:1,tenantId:'tenant',registryId:'camera',calibrationVersion:1,projectionSeq:2,bindings:[{measurementBindingId:'queue',status:'observed',observedAt:'2026-01-01T00:00:00.000Z'}]}};
 assert.equal(c.MeasurementCurrentOutputResultSchema.safeParse(result).success,true);
 assert.equal(c.MeasurementCurrentOutputResultSchema.safeParse({data:{...result.data,bindings:[...result.data.bindings,...result.data.bindings]}}).success,false);
 assert.equal(c.MeasurementCurrentOutputResultSchema.safeParse({data:{...result.data,bindings:[{...result.data.bindings[0],status:'unavailable'}]}}).success,false);
 assert.equal(c.MeasurementCurrentOutputResultSchema.safeParse({data:{...result.data,bindings:[{...result.data.bindings[0],eventId:'secret'}]}}).success,false);
 const snapshot={data:{tenantId:'tenant',registryId:'camera',measurementBindingIds:[],calibrationVersion:1,projectionSeq:2,complete:true,hasRetainedMembership:false,legacyEligible:true,assignments:[]}};
 assert.equal(c.MeasurementCurrentOutputRequestSchema.safeParse({version:1,snapshot,projection:{},internalToken:'fixture'}).success,true);
 assert.equal(c.MeasurementCurrentOutputRequestSchema.safeParse({version:1,snapshot,projection:{},internalToken:'fixture',actorId:'forged'}).success,false);
});
