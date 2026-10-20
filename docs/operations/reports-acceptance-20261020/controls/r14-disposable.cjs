'use strict';
// Cloud-only existing Reports owner read; the only deletable object is the new named R14 fixture.
require('reflect-metadata');
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {mongo}=require('mongoose');
const {resolveServiceMongoAuthority}=require('@veyviz/shared/dist/config/service-mongo');
const {reportArtifactSchema,reportArtifactObjectKey}=require('/app/dist/services/reports/src/services/report-artifact.js');
const tenantId='gated-community',siteId='stg133-20261010-r01-a1';
const reportRunId='RPT-gatedcommu-IDEM-f7107d3bcd77c8855476ab07';
const fixtureMarker='reports-r14-disposable-missing-20261020-01';
const digest=x=>crypto.createHash('sha256').update(x).digest('hex');
(async()=>{let client;try{
 const authority=resolveServiceMongoAuthority({serviceName:'Reports',envPrefix:'REPORTS',defaultDatabase:'veyviz_prod_reports',env:process.env,readFile:p=>fs.readFileSync(p,'utf8')});
 client=new mongo.MongoClient(authority.uri,{maxPoolSize:1,serverSelectionTimeoutMS:10000,appName:'reports-r14-disposable-owned-read'});await client.connect();
 const rows=client.db(authority.dbName).collection('reportRuns');
 const row=await rows.findOne({tenantId,reportRunId},{readConcern:{level:'majority'},maxTimeMS:10000});
 assert(row,'R14_OWNED_RUN_MISSING');
 assert.equal(row.snapshot?.template?.siteFacts?.scope?.siteId,siteId);
 assert.equal(JSON.parse(row.scope).site,siteId);
 assert(new Date(row.frozenAt).getTime()>=Date.parse('2026-10-20T09:33:00Z'),'R14_OLD_RUN_GUARD');
 const a=reportArtifactSchema.parse(row.artifact);
 assert.equal(a.bucket,'veyviz-staging-reports');
 assert.equal(a.objectKey,reportArtifactObjectKey(tenantId,reportRunId));
 const runHash=digest(JSON.stringify(row));
 const deliveryReferences=await client.db(authority.dbName).collection('notification_delivery_jobs').countDocuments({tenantId,sourceId:reportRunId},{maxTimeMS:10000});
 assert.equal(deliveryReferences,0,'R14_DELIVERY_REFERENCE_GUARD');
 // The existing Cloud operator, rather than the application identity, preserves the private backup.
 const receipt={kind:'r14-disposable-owned-artifact',phase:'authorized-runtime-metadata',complete:true,fixtureMarker,tenantId,siteId,reportRunId,artifact:a,runHash,deliveryReferences,objectDeleted:false,businessWrites:0,capturedAt:new Date().toISOString()};
 console.log(JSON.stringify(receipt));
}catch(e){console.log(JSON.stringify({kind:'r14-disposable-owned-artifact',complete:false,errorClass:e.name,errorCode:e.code??null,failure:/^[A-Z0-9_]+$/.test(e.message)?e.message:'R14_OWNER_OPERATION_FAILED'}));process.exitCode=1;}finally{await client?.close();}})();
