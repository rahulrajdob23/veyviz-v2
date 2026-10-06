'use strict';
// Source-only: preserve packet02 and all failed attempts; root owns actual Docker execution.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),vm=require('node:vm');
const dir=__dirname,sha=b=>crypto.createHash('sha256').update(b).digest('hex'),file=n=>path.join(dir,n),read=n=>fs.readFileSync(file(n),'utf8'),write=(n,b)=>fs.writeFileSync(file(n),b,{flag:'wx'});
const parentName='keycloak-upgrade-packet02-20261007.json',parentBytes=fs.readFileSync(file(parentName));
assert.equal(sha(parentBytes),'ee25a429aad2347ee0acf15d60b7dc267ed3a422a0def14533430d5c5ff73f97');
const parent=JSON.parse(parentBytes);assert.equal(parent.pins.length,106);for(const pin of parent.pins)assert.equal(sha(fs.readFileSync(pin.path)),pin.sha256,'parent_pin_unchanged');
const runtimeName='keycloak-upgrade-readiness03-runtime-20261007.cjs',oldRuntime=read('keycloak-upgrade-runtime02-20261007.cjs'),anchor="return docker(['exec','--env','PGPASSWORD',pgOwner.id,'psql'";
assert.equal(oldRuntime.split(anchor).length,2,'one_shared_pg_helper');
const successor=oldRuntime.replace(anchor,"return docker(['exec','--interactive','--env','PGPASSWORD',pgOwner.id,'psql'");
new vm.Script(successor,{filename:runtimeName});
async function control(source,interactive){
 const start=source.indexOf('async function pg(sql)'),end=source.indexOf('async function guard()',start);assert(start>0&&end>start);
 const calls=[],owner={id:'owned-control'},password='NOT_A_REAL_CREDENTIAL',sandbox={assert,pgOwner:owner,inspect:async o=>assert.equal(o,owner),env:{},secrets:{POSTGRES_PASSWORD:password},docker:async(args,options)=>{calls.push({args,options});return args.includes('--interactive')?'160015':'';}};
 const pg=new vm.Script(source.slice(start,end)+';pg').runInNewContext(sandbox),sql='SHOW server_version_num;';
 assert.equal(await pg(sql),interactive?'160015':'');assert.equal(calls.length,1);const call=calls[0];
 assert.equal(call.args.includes('--interactive'),interactive);assert.equal(call.options.input,sql);assert.equal(call.options.env.PGPASSWORD,password);assert.equal(call.options.timeout,30000);
 assert.deepEqual(Array.from(call.args).filter(v=>v!=='--interactive'),['exec','--env','PGPASSWORD',owner.id,'psql','--no-psqlrc','--set','ON_ERROR_STOP=1','-U','upgrade_owner','-d','postgres','-At']);
 return{interactive,sharedHelperConsumesSQL:true,nativeDockerCalls:0,simulationOnly:true};
}
(async()=>{
 const cases=[await control(oldRuntime,false),await control(successor,true)],common=require('./keycloak-upgrade-common02-20261007.cjs'),sentinel='effect-free-stdin-control';
 const native=await common.run(process.execPath,['-e',"process.stdin.setEncoding('utf8');let input='';process.stdin.on('data',v=>input+=v);process.stdin.on('end',()=>process.stdout.write(input));"],{input:sentinel});assert.equal(native.code,0);assert.equal(native.expired,false);assert.equal(native.out,sentinel);
 write(runtimeName,successor);
 const receiptName='keycloak-upgrade-readiness03-control-20261007.json';
 write(receiptName,JSON.stringify({kind:'keycloak-upgrade-readiness03-source-control',status:'pass',delta:'One --interactive flag in shared pg(sql); no other runtime change.',cases,commonRunActualNativeNodeStdin:{passed:true,exitCode:native.code,expired:native.expired},actualDockerControlExecuted:false,actualUpgradeExecuted:false,ownersStarted:0,databaseWrites:0,cloudMutations:0},null,2));
 const additions=[parentName,runtimeName,path.basename(__filename),receiptName,'keycloak-upgrade-26dfbbdb-6b87-4091-a625-c2e913e89a95-runtime.json','keycloak-upgrade-root-actual03-20261007.log'].map(n=>({path:file(n).replaceAll('\\','/'),sha256:sha(fs.readFileSync(file(n)))}));
 const packetName='keycloak-upgrade-readiness03-packet-20261007.json',packet={...parent,kind:'keycloak-persisted-upgrade-stdin-repair-successor03-prepared',readinessRepair:{parentPacket:additions[0],failedActualRuntime:additions[4],failedActualRootLog:additions[5],rootCause:'common02.run forwards host stdin; runtime02 docker exec did not enable container stdin. All pg(sql) calls shared the omission.',runtimeDelta:'--interactive added in shared pg(sql)',sourceControl:additions[3],nativeDockerControlRequired:true,rootOwnsActualLaunch:true,original106PinsPreserved:true,existingStoreWrites:0},pins:[...parent.pins,...additions]};
 write(packetName,JSON.stringify(packet,null,2));const packetHash=sha(fs.readFileSync(file(packetName)));
 const oldCommand=read('keycloak-upgrade-root-command-DRAFT02-20261007.ps1');assert(oldCommand.includes(parentName));assert(oldCommand.includes(sha(parentBytes)));assert(oldCommand.includes('keycloak-upgrade-runtime02-20261007.cjs'));
 const command=oldCommand.replace(parentName,packetName).replace(sha(parentBytes),packetHash).replace('keycloak-upgrade-runtime02-20261007.cjs',runtimeName),commandName='keycloak-upgrade-readiness03-root-command-DRAFT-20261007.ps1';write(commandName,command);
 console.log(JSON.stringify({packet:file(packetName),packetSHA256:packetHash,pins:packet.pins.length,runtimeSHA256:sha(Buffer.from(successor)),command:file(commandName),commandSHA256:sha(fs.readFileSync(file(commandName))),sourceControlSHA256:sha(fs.readFileSync(file(receiptName))),ownersStarted:0,databaseWrites:0,actualDockerControlExecuted:false}));
})().catch(e=>{console.error(JSON.stringify({name:e.name,code:e.code??'readiness03_prepare_failed'}));process.exitCode=1;});
