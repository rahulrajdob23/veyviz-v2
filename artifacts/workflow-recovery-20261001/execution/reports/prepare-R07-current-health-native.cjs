'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const dir=__dirname,original=fs.readFileSync(path.join(dir,'recording-coverage-admission-real-owner.cjs'),'utf8');
let next=original.replaceAll('recording_coverage_','report_health_').replaceAll('recording-coverage-admission-real-owner-','R07-current-health-native-');
function replace(before,after){assert.equal(next.split(before).length,2,'Unique retained anchor required');next=next.replace(before,after);}
replace("const ro=await reportOwner();await ro.domain.reportSettingsSet",`const ro=await reportOwner();
 const healthObservedAt=new Date(Date.now()-3600000).toISOString();
 await ro.c.collection('camera_live_states').insertMany([
  {tenantId,cameraId:'camera-a',status:'online',updatedAt:Date.parse(healthObservedAt)},
  {tenantId,cameraId:'camera-b',status:'degraded',updatedAt:Date.parse(healthObservedAt)},
  {tenantId:foreignTenant,cameraId:'camera-f',status:'offline',updatedAt:Date.now()},
 ]);
 proof.healthInputs={reportWindow:[0,100000],observedAt:healthObservedAt,currentSnapshotDiffersFromHistoricalPeriod:true};
 await ro.domain.reportSettingsSet`);
replace("proof.checks.push('Actual Reports admits independent index/media duration metrics and retains partial index/unavailable playback');",`proof.checks.push('Actual Reports admits independent index/media duration metrics and retains partial index/unavailable playback');
 const health=sources.systemHealth;
 assert.equal(health.status,'available');
 assert.deepEqual(health.metrics,{configuredCameras:2,onlineCameras:1,degradedCameras:1,confirmedOfflineCameras:0,unreportedCameras:0});
 assert.match(health.timeBasis,/Current camera status snapshot captured at/);
 assert.match(health.timeBasis,/historical uptime is unavailable/);
 assert.equal(admitted.data.analytics.systemUptimePct,undefined);
 proof.healthDiagnostic={source:health,actualSupportingObservationAt:healthObservedAt,freshnessRetained:health.dataThrough===healthObservedAt};
 proof.checks.push('Real current camera snapshot differs from report period, foreign input excluded, positive retained index remains partial and historical uptime unavailable');`);
replace("proof.currentAfterSupportedIngest=current;proof.final=",`proof.currentAfterSupportedIngest=current;
 assert.deepEqual(saved.snapshot.templateData?.siteFacts?.sources?.systemHealth ?? replay.data.siteFacts.sources.systemHealth,health);
 proof.checks.push('Independent cold saved facts retain exact current-versus-period camera statement');
 assert.equal(proof.healthDiagnostic.freshnessRetained,true,'R07 current-health claim drops actual retained observation freshness');
 proof.final=`);
fs.writeFileSync(path.join(dir,'R07-current-health-native.cjs'),next,{flag:'wx'});
console.log('NEW R07 native diagnostic prepared; original R06 driver unchanged.');
