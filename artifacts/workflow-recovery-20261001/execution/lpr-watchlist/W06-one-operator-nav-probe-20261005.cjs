'use strict';
// Node preload for the unchanged supervised resume entrypoint. Defines no startup effects.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),readline=require('node:readline'),c=require('./W06-runtime-common.cjs');
async function probeMain({freeze,retainedFixture}){
 const receipt={planId:c.packet().planId,freeze,mode:'one_operator_navigation_probe',stage:'probe_admission',auth:[],navigationDiagnostics:[],completed:false,phaseComplete:false,fullW06Accepted:false,fixture:retainedFixture,maximumCodeFlows:1,codeFlowsUsedBefore:12,approvedTotalCap:15},cleanup=[];let artifact;
 const stage=value=>{receipt.stage=value;process.stdout.write(JSON.stringify({type:'w06_navigation_probe_progress',stage:value,pid:process.pid})+'\n');};
 try{
  assert.equal(process.stdin.isTTY,true);c.admit(freeze,{reportsRequired:true});assert.equal(freeze.d07FinalCustody,true);assert.equal(freeze.reportsCurrentCustody,true);const p=c.packet();assert.equal(retainedFixture.tenantId,p.clone.ownedTenant);
  const {MongoClient}=require('mongodb'),mongo=new MongoClient('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',{serverSelectionTimeoutMS:4000});cleanup.push(()=>mongo.close());await mongo.connect();
  const report=await mongo.db(p.clone.targetDb).collection('reportRuns').findOne({tenantId:p.clone.ownedTenant,reportRunId:'RPT-W06-c13e72f7-34e9-4d75-ac5e-7fd4ad26e906'});assert(report?.artifact&&report.summary!==undefined,'same_frozen_report_artifact_required');receipt.retainedReport={reportId:report.reportRunId,scope:report.scope,snapshotSha256:c.sha(JSON.stringify(report.snapshot)),artifactSha256:report.artifact.sha256,objectKey:report.artifact.objectKey,generation:report.artifact.generation};receipt.fixture={...retainedFixture,reportId:report.reportRunId};
  const mongoose=require('mongoose'),connection=mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',{dbName:p.clone.targetDb,serverSelectionTimeoutMS:4000,maxPoolSize:5});cleanup.push(()=>connection.close());await connection.asPromise();
  stage('same_owned_reuse_sealed');const auth=await require('./W06-recover-human-auth.cjs').recover({freeze,cleanup,receipt});assert.equal(receipt.humanCredentialCustody.mode,'reuse-sealed');assert.equal(receipt.humanCredentialCustody.resetCalls,0);const operator=auth.humans.find(human=>human.key==='operator');assert(operator);assert.equal(operator.realm,p.clone.ownedTenant);
  stage('existing_native_topology_and_iam');const topology=await require('./W06-chain-topology.cjs').prepare({connection,cleanup,receipt});await require('./W06-continuation-iam.cjs').prepare({freeze,connection,topologyPort:topology.port,humans:auth.humans,cleanup,receipt});assert.equal(receipt.iamMutations.length,0);
  stage('existing_native_owner_setup');const owners=await require('./W06-chain-owners.cjs').prepare({connection,topology,cleanup,receipt,existingFixture:retainedFixture});
  stage('existing_guarded_gateway');const http=await require('./W06-chain-http.cjs').start({freeze,auth,cleanup,receipt,webPort:auth.webPort,owners});
  const {chromium}=require(path.join(c.root,'apps/web/node_modules/@playwright/test')),browser=await chromium.launch({headless:true});cleanup.push(()=>browser.close());const checks=require('./W06-chain-browser.cjs');
  stage('ONE_genuine_operator_login');receipt.maximumAttemptedCodeFlows=1;const session=await checks.login({browser,human:operator,...http,keycloakBase:auth.baseUrl,receipt,acceptLegal:false});cleanup.push(()=>session.context.close());assert.equal(receipt.auth.length,1);assert.equal(receipt.auth[0].human,'operator');
  stage('ONE_actual_watchlist_alert_link_click');await checks.captureLinkedAlertNavigation({session,fixture:receipt.fixture,webUrl:http.webUrl,receipt});receipt.probeCompleted=true;receipt.phaseComplete=true;
 }catch(error){receipt.failedStage=receipt.stage;receipt.error=c.publicError(error);receipt.probeCompleted=false;process.exitCode=1;}
 finally{
  receipt.probeOutcomeArtifact=c.save('operator-nav-probe-outcome',{...receipt,cleanupPending:true});receipt.cleanup=[];
  for(const close of cleanup.reverse())try{await close();receipt.cleanup.push({closed:true});}catch(error){receipt.cleanup.push({closed:false,error:c.publicError(error)});process.exitCode=1;}
  receipt.resourcesClosed=receipt.cleanup.every(row=>row.closed);receipt.constructedResources='MongoClient, Mongoose connection, existing registered owner/HTTP clients, browser and single operator context; LIFO cleanup callbacks; no extra client factory';receipt.codeFlowsObserved=receipt.auth.length;receipt.noFixtureCreate=true;receipt.noReportGeneration=true;receipt.noCold=true;receipt.fullW06Accepted=false;
  artifact=c.save('operator-nav-probe',receipt);process.stdout.write(JSON.stringify({type:'w06_navigation_probe_final',artifact,probeCompleted:receipt.probeCompleted,failedStage:receipt.failedStage,error:receipt.error,codeFlowsObserved:receipt.codeFlowsObserved,resourcesClosed:receipt.resourcesClosed,fullW06Accepted:false})+'\n');
 }
 if(!receipt.resourcesClosed)process.exitCode=1;
 process.stdout.write(JSON.stringify({state:'live_PTY_private_memory',ownedHeavyResourcesClosed:receipt.resourcesClosed,commands:['quit'],pid:process.pid})+'\n');const lines=readline.createInterface({input:process.stdin});for await(const line of lines){if(line.trim()==='quit'){lines.close();break;}process.stdout.write(JSON.stringify({commands:['quit'],pid:process.pid})+'\n');}
 return{receipt,artifact};
}
if(require.main===module){process.stdout.write(JSON.stringify({prepared:true,execution:false,entry:'Node --require preload; unchanged W06-resume-wrapper.cjs --execute actual main',maximumCodeFlows:1,noFixtureCreate:true,noReportGeneration:true,noCold:true})+'\n');}
else{assert.equal(path.resolve(process.argv[1]),path.join(__dirname,'W06-resume-wrapper.cjs'),'probe_requires_actual_existing_resume_main');assert.equal(process.argv[2],'--execute');assert.equal(process.argv[7],'--reuse-sealed');require('./W06-continuation-main.cjs').main=probeMain;}
module.exports={probeMain};
