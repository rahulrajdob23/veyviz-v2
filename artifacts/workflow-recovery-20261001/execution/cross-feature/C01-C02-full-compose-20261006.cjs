'use strict';
// Preparation only: preserve the admitted prefix and write new C-owned leaves.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
function copy(source,target,edits){let text=fs.readFileSync(path.join(__dirname,source),'utf8');for(const[from,to]of edits){assert(text.includes(from),source+': missing '+from.slice(0,90));text=text.replace(from,to);}fs.writeFileSync(path.join(__dirname,target),text,{flag:'wx'});}
copy('../applying-human/Applying-human-topology.cjs','C01-C02-full-topology-20261006.cjs',[
 ["require('./Applying-human-common.cjs')","require('../applying-human/Applying-human-common.cjs')"],
 ['expectedDatabase = c.selected.database })','expectedDatabase = c.selected.database, identitySource })'],
 ['new C.TopologySyncOutboxService(m.events, m.counters, m.agents)','new C.TopologySyncOutboxService(m.events, m.counters, m.agents, identitySource)'],
 ['return { m, app, port, domain, sites','return { m, app, port, domain, outbox, sites']
]);
copy('../applying-human/Applying-human-alerts.cjs','C01-C02-full-alerts-20261006.cjs',[
 ["require('./Applying-human-common.cjs')","require('../applying-human/Applying-human-common.cjs')"],
 ["require('./Applying-human-common.cjs')","require('../applying-human/Applying-human-common.cjs')"],
 ["assert.equal(storage.isEnabled(),false,'native_storage_disabled_no_fixture_media');","assert.equal(storage.isEnabled(),true,'owned real storage SDK emulator required');"],
 ['return {...m,deliveryOutbox,deliveryJobs:jobs,deliveryAttempts:attempts,journalModel:','return {...m,app,deliveryOutbox,deliveryJobs:jobs,deliveryAttempts:attempts,journalModel:']
]);
copy('../applying-human/Applying-human-gateway.cjs','C01-C02-full-gateway-20261006.cjs',[
 ["['api/topology/ai-rule-measurements','AiRuleMeasurements']","['api/topology/ai-rule-measurements','AiRuleMeasurements'],['api/media/media','Media'],['api/recordings/recordings','Recordings'],['api/analytics/analytics','Analytics']"],
 ["controllers.push(load('api/alert-types/alert-types.controller').AlertTypesController);","controllers.push(load('api/alert-types/alert-types.controller').AlertTypesController,load('api/reports/reports.controller').ReportsController);\nservices.push(load('services/storage.service').StorageService,load('services/reports.service').ReportsService,load('services/report-settings.service').ReportSettingsService);"],
 ["require(fixture.family==='D21'?'./Applying-human-D21-warm.cjs':'./Applying-human-warm.cjs')","require(fixture.family==='D21'?'../applying-human/Applying-human-D21-warm.cjs':'../applying-human/Applying-human-warm.cjs')"]
]);
copy('C01-C02-native-http-20261006.cjs','C01-C02-full-http-20261006.cjs',[
 ["../applying-human/Applying-human-gateway.cjs","C01-C02-full-gateway-20261006.cjs"],
 ['const sockets=new Set(),proxy=',"let dropNextPublish=false;const sockets=new Set(),proxy="],
 ['reply=>{response.writeHead(reply.statusCode,reply.headers);reply.pipe(response);}',"reply=>{if(dropNextPublish&&request.method==='POST'&&/\\/calibration\\/publish(?:\\?|$)/.test(request.url)){dropNextPublish=false;receipt.c02PublicationTransport={upstreamStatus:reply.statusCode,at:new Date().toISOString(),committedResponseLost:true};reply.resume();reply.once('end',()=>response.destroy());return;}response.writeHead(reply.statusCode,reply.headers);reply.pipe(response);}"],
 ['return{webUrl,authRedisUrl:','return{dropNextPublish(){dropNextPublish=true;},webUrl,authRedisUrl:']
]);
copy('C01-C02-native-scope-20261006.cjs','C01-C02-full-scope-20261006.cjs',[
 ["'camera.streams.read', ...(human.signedRole==='admin'?['alerts.types.configure']:[])","'camera.streams.read','alerts.alerts.read','recordings.files.read','analytics.analytics.read','report.summary.read','report.template_data.read', ...(human.signedRole==='admin'?['alerts.types.configure']:[])"]
]);
copy('../lpr-watchlist/W06-chain-reports.cjs','C01-C02-full-reports-20261006.cjs',[
 ["c=require('./W06-runtime-common.cjs')","c=require('./C01-C02-native-common-20261006.cjs')"],
 ['assert.equal(receipt.freeze.reportsFinalFreeze,true);','assert.equal(receipt.freeze.fullChainSourceBound,true);']
]);
console.log(JSON.stringify({prepared:true,owners:0,auth:0,writes:'new owned helper files only'}));
