'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'../../../..'),prefix='artifacts/workflow-recovery-20261001/execution/permissions/',sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function ref(name){const relative=prefix+name;return{path:relative,sha256:sha(fs.readFileSync(path.join(root,relative)))};}
function read(name){return JSON.parse(fs.readFileSync(path.join(__dirname,name),'utf8').replace(/^\uFEFF/,''));}
async function qualify(){
 const s=read('P02-native-18-main.state.json'),m=read('P02-native-18-main.monitor.json'),lease=read('P02-native-launch-ready18-20261006.json');
 assert.equal(s.error.message,'explicit root-reviewed privacy overlay required');assert.equal(s.completed,false);assert.equal(s.codeFlows,3);
 assert(s.resourcesClosed&&s.cleanup.length===85&&s.cleanup.every(x=>x.closed===true));
 for(const x of s.p02PositiveInverses)assert(x.registeredBeforeWrite&&x.completed);
 assert(s.p02NativeStaleIncidentInverse.completed);
 for(const key of ['allOriginalRowsRawExact','allCurrentReportsRawExact','originalSourceRawExact','retainedCheckpointUnchanged','retainedNativeSessionsRawExact','ownNativeSessionsRemoved'])assert.equal(s.p02StoreCleanup[key],true);
 assert(m.closed&&m.nativeExit===1&&m.abortReason===null);assert.deepEqual(m.remainingOwnedPids,[]);
 const pids=[...new Set([...m.owned.map(x=>x.pid),m.rootIdentity.parentPid])];
 const ports=[s.http.gatewayPort,s.http.webPort,s.processorBoundary.port,55415];
 assert(pids.length<32&&pids.every(Number.isInteger));assert(ports.every(Number.isInteger));
 const script='$ownedPids=@('+pids.join(',')+');$ownedPorts=@('+ports.join(',')+');@{pids=@(Get-CimInstance Win32_Process|Where-Object {$ownedPids -contains [int]$_.ProcessId}|Select-Object -ExpandProperty ProcessId);ports=@(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue|Where-Object {$ownedPorts -contains [int]$_.LocalPort}|Select-Object -ExpandProperty LocalPort -Unique)}|ConvertTo-Json -Compress';
 const physical=JSON.parse(execFileSync('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-WindowStyle','Hidden','-Command',script],{encoding:'utf8',windowsHide:true,timeout:15000,maxBuffer:8192}));
 assert.deepEqual(physical.pids,[]);assert.deepEqual(physical.ports,[]);
 const container=JSON.parse(execFileSync('docker',['--context','desktop-linux','inspect','--format','{{json .State.Running}}','workflow-w06-keycloak-26ad8a14'],{encoding:'utf8',windowsHide:true,timeout:10000}));assert.equal(container,false);
 assert.equal(sha(fs.readFileSync(lease.currentCheckpoint.path)),lease.currentCheckpoint.sha256);assert.equal(fs.statSync(lease.currentCheckpoint.path).size,lease.currentCheckpoint.bytes);
 const {MongoClient,BSON}=require('mongodb'),client=new MongoClient('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',{maxPoolSize:1});
 let cloneSHA256,sourceSHA256;
 try{
  await client.connect();const db=client.db('workflow_w06_26ad8a1446c443b1aafeb17999870e63');
  // Same bounded native capture as the tested graph inverse; read-only independent observation.
  const source=fs.readFileSync(path.join(__dirname,'P02-native-root-graph03-20261006.cjs'),'utf8'),line=source.split('\n').find(x=>x.startsWith('async function capture(db)'));
  assert(line);const capture=Function('assert',line+'\nreturn capture;')(assert);
  cloneSHA256=sha(BSON.EJSON.stringify(await capture(db),{relaxed:false}));assert.equal(cloneSHA256,s.p02StoreBefore.sha256);
  const common=require('../lpr-watchlist/W06-runtime-common.cjs');sourceSHA256=sha(JSON.stringify(await common.whole(client.db(common.packet().clone.sourceDb))));assert.equal(sourceSHA256,s.p02StoreBefore.originalSourceSHA256);
 }finally{await client.close();}
 const result={kind:'P02-actual18-root-qualified-failed-closure',at:new Date().toISOString(),authorizedBy:'root',rootReviewed:true,completed:false,familyAccepted:false,resourcesClosed:true,ownerDataClosureQualified:true,remainingOwnedPids:[],state:ref('P02-native-18-main.state.json'),monitor:ref('P02-native-18-main.monitor.json'),parent:ref('P02-native-18-main.parent.json'),lease:ref('P02-native-launch-ready18-20261006.json'),originalFailurePreserved:true,nativeMainExit:1,mainAccepted:false,coldAccepted:false,authFlows:3,inverses:{nativeClosed:85,positiveCompleted:s.p02PositiveInverses.length,exactOriginalStore:true,exactOriginalReports:true,exactOriginalNativeSessions:true},freshPhysical:{checkedPids:pids,checkedPorts:ports,...physical,containerRunning:container},freshMongo:{cloneSHA256,sourceSHA256,readOnly:true},checkpoint:lease.currentCheckpoint,closureDataWrites:0,sourceFix:{path:prefix+'P02-native-composition-remaining15-20261006.cjs',sha256:sha(fs.readFileSync(path.join(__dirname,'P02-native-composition-remaining15-20261006.cjs')))}};
 const file=path.join(__dirname,'P02-actual18-root-closed-custody-20261007.json');fs.writeFileSync(file,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify({custody:ref(path.basename(file)),resourcesClosed:true,ownerDataClosureQualified:true,familyAccepted:false}));
}
if(require.main===module)qualify().catch(error=>{console.error(JSON.stringify({name:error.name,message:error.message}));process.exitCode=1;});
module.exports={qualify};
