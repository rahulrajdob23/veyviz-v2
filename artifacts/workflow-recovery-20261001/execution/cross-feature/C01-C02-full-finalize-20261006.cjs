'use strict';
// Edits only this task's NEW, still-unfrozen full helpers; never the admitted prefix/product.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
function edit(name,pairs){const file=path.join(__dirname,name);let value=fs.readFileSync(file,'utf8');for(const[from,to]of pairs){assert(value.includes(from),name+': '+from.slice(0,70));value=value.replace(from,to);}fs.writeFileSync(file,value);}
edit('C01-C02-full-effects-20261006.cjs',[
 ["{tenantId,ruleId:{$in:projection.rules.map(x=>x.ruleId)},ruleEpisodeOperation:","{tenantId,'payload.aiRule.ruleId':{$in:projection.rules.map(x=>x.ruleId)},ruleEpisodeOperation:"],
 ["sequence:++sequence,occurredAt:now(),emittedAt:now()","sequence:++sequence,occurredAt:new Date(start+row.offset*1000).toISOString(),emittedAt:now()"],
 ["const trigger=page.getByTestId('alert-row-'+row.id);","const visible=list.body.data.find(value=>value.incidentId===row.incidentId);assert(visible,'actual incident list member required');const trigger=page.getByTestId('alert-row-'+visible.id);"],
 ['nativeAlertID:row.id,incidentId:row.incidentId','nativeAlertID:visible.id,incidentId:row.incidentId'],
 ["alertRecording:row.alertRecording}","alertRecording:{bucket:row.alertRecordingBucket,objectKey:row.alertRecordingObjectKey,url:row.alertRecordingUrl}}"],
 ["const pdf=await session.context.request.get(new URL('/web-api/reports/'","assert.equal(run.snapshot.template.alerts.total,final.incidents,'native report incident count matches same C owners');const daily=run.snapshot.template.incidentFacts.daily;assert.equal(daily.reduce((sum,bucket)=>sum+bucket.detectionCount,0),final.detections,'native report detection buckets match same C owners');const pdf=await session.context.request.get(new URL('/web-api/reports/'"]
]);
console.log(JSON.stringify({prepared:true,owners:0,writes:'owned unfrozen helpers only',productEdits:0}));
