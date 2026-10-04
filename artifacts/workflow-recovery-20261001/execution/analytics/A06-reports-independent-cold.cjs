'use strict';
require('reflect-metadata');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto'),mongoose=require('mongoose');
const input=process.argv[2];assert(input,'Pass the immutable native A06 receipt path');
const receipt=JSON.parse(fs.readFileSync(input,'utf8')),root=process.cwd();assert.match(receipt.dbName,/^a06_reports_[a-f0-9]{32}$/);
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex'),sha=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const {renderEnterpriseReportHtml}=require(path.join(root,'services/reports/dist/services/reports/src/services/report-html.renderer.js'));
async function main(){let conn;const proof={sourceReceipt:path.basename(input),sourceReceiptSha:sha(input),dbName:receipt.dbName,tenantId:receipt.tenantId,checks:[],fixturesRetained:true};try{
for(const [p,h]of Object.entries(receipt.finalPins))assert.equal(sha(path.join(root,p)),h,'Changed guarded byte '+p);
conn=await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',{dbName:receipt.dbName,serverSelectionTimeoutMS:3000}).asPromise();
proof.collections={};for(const [collection,expected]of Object.entries(receipt.coldCollections)){const rows=await conn.collection(collection).find({tenantId:receipt.tenantId}).sort({_id:1}).toArray();assert.equal(rows.length,expected.count,collection+' cardinality');assert.equal(hash(rows),expected.sha,collection+' whole records');proof.collections[collection]={count:rows.length,sha:hash(rows)};}
proof.checks.push('Five independent cold collections exactly match whole source/incident/journal/change/frozen native records');
proof.rendered=[];for(const observation of receipt.observations){const rows=await conn.collection('report_runs').find({tenantId:receipt.tenantId,'snapshot.template.meta.dateFrom':new Date(observation.from).toISOString()}).toArray();assert.equal(rows.length,1);const html=renderEnterpriseReportHtml({data:rows[0].snapshot.template}),bytes=createHash('sha256').update(html).digest('hex');assert.equal(bytes,observation.rendered.sha);assert.equal(rows[0].snapshot.template.incidentFacts.total,observation.expectedIds.length);assert.equal(rows[0].snapshot.template.incidentFacts.detectionTotal,observation.expectedDetections);proof.rendered.push({from:observation.from,to:observation.to,sha:bytes,total:rows[0].snapshot.template.incidentFacts.total,detectionTotal:rows[0].snapshot.template.incidentFacts.detectionTotal});}
proof.checks.push('Fresh-process native renderer reproduces frozen exact golden counts and complete HTML bytes');proof.status='passed';
}catch(e){proof.status='failed';proof.error={name:e.name,message:String(e.message).slice(0,260)};}finally{await conn?.close();proof.cleanupClosed=true;proof.capturedAt=new Date().toISOString();const name='A06-reports-independent-cold-'+proof.capturedAt.replaceAll(':','-')+'.json';fs.writeFileSync(path.join(__dirname,name),JSON.stringify(proof,null,2)+'\n');console.log(JSON.stringify({file:name,status:proof.status,checks:proof.checks,error:proof.error}));if(proof.status!=='passed')process.exitCode=1;}}
main();
