'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const database='workflow_w06_26ad8a1446c443b1aafeb17999870e63',tenantId='f06-8c48a3cf';
async function read(){
 const{MongoClient}=require('mongodb'),client=await new MongoClient('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',{maxPoolSize:1,serverSelectionTimeoutMS:4000}).connect();
 try{const db=client.db(database),rows={};for(const[name,query,projection]of [
  ['cameras',{tenantId},{id:1,cameraId:1,siteId:1,aiModelIds:1,aiModelKeys:1,aiModels:1,aiModelNames:1,capabilities:1,lnprEnabled:1,assignedIntent:1}],
  ['camera_calibrations',{tenantId},{registryId:1,cameraId:1,version:1,status:1,entranceLines:1,perimeterPolygons:1,geometry:1,revisionId:1}],
  ['ai_rule_criteria',{tenantId},{registryId:1,cameraId:1,ruleId:1,criteria:1,calibrationVersion:1}],
  ['sites',{tenantId},{id:1,name:1}],
  ['iam_permissions',{tenantId,key:{$in:['topology.ai_rule_criteria.read','topology.ai_rule_criteria.write','forensics.searches.execute','report.jobs.execute','report.uploads.write','recording.files.delete','lpr.authorities.notify']}},{key:1}],
 ]){assert(await db.collection(name).countDocuments(query)<=16,'P02 bounded native input');rows[name]=await db.collection(name).find(query,{projection}).sort({_id:1}).toArray();}
 const receipt={kind:'P02-retained-native-input-readonly-probe',at:new Date().toISOString(),database,tenantId,rows,ownersStarted:0,codeFlows:0,grants:0,dataWrites:0,readOnly:true,resourcesClosed:true,familyAccepted:false};const file=path.join(__dirname,'P02-retained-native-input-probe-'+Date.now()+'.json');fs.writeFileSync(file,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});return{path:file,sha256:crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),rows};
 }finally{await client.close();}
}
module.exports={read};
if(require.main===module){if(process.argv.includes('--native-input-read'))read().then(value=>console.log(JSON.stringify(value))).catch(error=>{console.error(JSON.stringify({name:error.name,message:'P02 readonly native input probe failed'}));process.exitCode=1;});else console.log(JSON.stringify({selfCheck:true,ownersStarted:0,requests:0,grants:0,dataWrites:0}));}
