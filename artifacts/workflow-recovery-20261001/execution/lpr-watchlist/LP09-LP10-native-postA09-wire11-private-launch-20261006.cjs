require('./LP09-LP10-native-postA09-wire11-ui-20261006.cjs');
'use strict';
require('./LP09-LP10-native-postA09-wire11-descriptor-contract-20261006.cjs').bootstrap();
require('../analytics/Analytics-LP10-Web10-memoized-reviewed-admission-20261006.cjs').install();
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{spawn,execFileSync}=require('node:child_process'),graph=require('./LP09-LP10-native-postA09-wire09-graph-20261006.cjs'),root=path.resolve(__dirname,'../../../..');
async function launch(){if(process.argv.includes('--execute')){
 const index=process.argv.indexOf('--lease');assert(index>=0&&process.argv[index+1]);const lease=JSON.parse(fs.readFileSync(path.resolve(root,process.argv[index+1])));graph.leaseGate(lease);require('./LP09-LP10-native-postA09-wire09-source-admission-20261006.cjs').entry(lease);const descriptor=JSON.parse(fs.readFileSync(path.resolve(root,lease.runPacket))),custody=['--supervised-wrapper-custody',path.join(__dirname,'W06-resume-wrapper.cjs'),'--freeze-sha',descriptor.freeze.sha256,'--prefix',path.resolve(root,lease.prefix)];
 const freeMiB=Number(execFileSync('powershell',['-NoProfile','-Command','[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024)'],{encoding:'utf8',windowsHide:true,timeout:10000}).trim());assert(freeMiB>=1800,'LP_native_main_cold_1800MiB_required');
 const inherited=require('dotenv').parse(fs.readFileSync('E:/Quadbridge/Veyviz/Veyviz_mobile_app/veyviz-mobile-app-v1/.env.local.vm')),env={...process.env};for(const key of ['INTERNAL_SERVICE_TOKEN','WS_TICKET_SECRET']){assert(inherited[key]?.length>=16,'existing_private_operator_key_required');env[key]=inherited[key];}const child=spawn(process.execPath,['--max-old-space-size=512',path.join(__dirname,'LP09-LP10-native-postA09-wire11-main-20261006.cjs'),...process.argv.slice(2),...custody],{cwd:root,env,windowsHide:true,stdio:'inherit'});for(const key of Object.keys(inherited))delete inherited[key];for(const key of ['INTERNAL_SERVICE_TOKEN','WS_TICKET_SECRET'])delete env[key];child.once('error',error=>{console.error(JSON.stringify(graph.safe(error)));process.exitCode=1;});child.once('close',(code,signal)=>{assert.equal(signal,null);process.exitCode=code??1;});
}else{assert.throws(()=>graph.leaseGate({}));console.log(JSON.stringify({selfCheck:true,privateKeysRead:0,nativeRuntimeCalls:0,fixtureWrites:0,authenticationFlows:0}));}

}
launch().catch(error=>{console.error(JSON.stringify(graph.safe(error)));process.exitCode=1;});
