'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../../../..'),cross=path.join(root,'artifacts/workflow-recovery-20261001/execution/cross-feature'),prefix='C06-C07-C05-image04-',sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const packetPath=path.join(cross,prefix+'packet.json'),oldPacket=fs.readFileSync(packetPath),p=JSON.parse(oldPacket),changes=[];
function change(code,from,to,label){assert(code.includes(from),label);assert.equal(code.indexOf(from),code.lastIndexOf(from),label);changes.push({label,before:from,after:to});return code.replace(from,to);}
function verifyOld(name){const file=path.join(cross,prefix+name),row=p.files.find(x=>x.path.endsWith('/'+prefix+name));assert(row);assert.equal(sha(fs.readFileSync(file)),row.sha256,'existing prepared source changed:'+name);return fs.readFileSync(file,'utf8');}
let gateway=verifyOld('gateway.cjs'),graph=verifyOld('graph.cjs');
for(const name of ['gateway.cjs','graph.cjs','packet.json','descriptor.json','root.command.ps1'])fs.writeFileSync(path.join(__dirname,'C06-C07-C05-extracted-binding-20261007-before-serving-fix02-'+name),fs.readFileSync(path.join(cross,prefix+name)),{flag:'wx'});
const binding=String.raw`function image04ServingBinding(){assert.equal(require.cache[image04DTO.binding.physicalFilename]?.exports,image04DTO.exports,'actual serving Gateway selected DTO cache required');return{...image04DTO.binding,executedFromModuleCache:true,gatewayPid:process.pid,packetSHA256:process.env.C06_C07_C05_IMAGE04_PACKET_SHA};}
`;
gateway=change(gateway,'function membership(){',binding+'function membership(){','Gateway-serving-module-cache-binding');
gateway=change(gateway,"process.send({kind:'ready',port:app.getHttpServer().address().port,pins:pins(),captureCount})","process.send({kind:'ready',port:app.getHttpServer().address().port,pins:pins(),captureCount,image04Binding:image04ServingBinding()})",'Gateway-ready-executed-binding');
gateway=change(gateway,"process.send({kind:'warm',value})","process.send({kind:'warm',value,image04Binding:image04ServingBinding()})",'Gateway-warm-executed-binding');
graph=change(graph,"'./C03-C05-native-http-20261006.cjs'","'./"+prefix+"http.cjs'",'Graph-actual-serving-HTTP-successor');
graph=change(graph,'.start({ auth, cleanup, receipt, webPort, gatewayPort, redisUrl, nextAuthSecret:','.start({ auth, cleanup, receipt, fixture, webPort, gatewayPort, redisUrl, nextAuthSecret:','Graph-real-existing-fixture-to-native-warm');
let http=fs.readFileSync(path.join(cross,'C03-C05-native-http-20261006.cjs'),'utf8');
const validator=String.raw`function validateImage04Serving(message,pid){
 const p=require('./C06-C07-C05-image04-bootstrap.cjs').packet(),b=message.image04Binding;assert(b,'actual serving Gateway binding required');assert.equal(b.gatewayPid,pid);assert.equal(b.executedFromModuleCache,true);assert.equal(b.packetSHA256,process.env.C06_C07_C05_IMAGE04_PACKET_SHA);assert.equal(b.requestSHA256,p.compiledRequest.sha256);
 assert.equal(b.physicalSHA256,'37880cf5aeff4eb88b4fa6eb4c2ca95bf7825a7d6fd81cc87d929481aa265f3c');assert.equal(b.executedSHA256,'0084bf9f4ddf56c7589735afabc7e0caad00806d39ea22bcb3a77a3d762a9995');assert.equal(b.nativeSource.sha256,'063a1f11273e1339370cb9ccf6c7b97480d0c13261a1cb4c84a7564e1bc48942');assert.equal(b.nativeSourceCommit,'c0724751e5d71525a975236b94ef3068bd161ffc');
 if(message.kind==='ready'){const row=message.pins['services/api-gateway/src/dto/lpr.dto.ts'];assert(row);assert.equal(row.physicalDistSHA,b.physicalSHA256);assert.equal(row.distSHA,b.executedSHA256);assert.equal(row.selectedNativeSource.sha256,b.nativeSource.sha256);}
 return b;
}
`;
http=change(http,'async function start({auth,cleanup,receipt,webPort,gatewayPort,redisUrl,nextAuthSecret,guard}){',validator+'async function start({auth,cleanup,receipt,fixture,webPort,gatewayPort,redisUrl,nextAuthSecret,guard}){','HTTP-serving-binding-validator-and-real-fixture');
http=change(http,"'C03-C05-native-gateway-20261006.cjs'","'"+prefix+"gateway.cjs'",'HTTP-actual-serving-child-fork');
const ready="const ready=await wait('ready');assert.equal(ready.port,gatewayPort);assert.equal(ready.captureCount,1);receipt.gateway=ready;";
const guarded=String.raw`const ready=await wait('ready');assert.equal(ready.port,gatewayPort);assert.equal(ready.captureCount,1);const readyBinding=validateImage04Serving(ready,gateway.pid);receipt.gateway=ready;
 assert(fixture?.scope?.tenantId&&fixture.camera?.cameraId,'actual existing D21 fixture required');const human=auth.humans.find(x=>x.signedRole==='admin');assert(human);
 const warmPending=wait('warm');gateway.send({kind:'warm',fixture:{family:'D21',...fixture.scope,sub:human.sub,signedRole:human.signedRole,cameraId:fixture.camera.cameraId}});const initialWarm=await warmPending;assert(!initialWarm.error,'image04 actual serving native warm failed');const warmBinding=validateImage04Serving(initialWarm,gateway.pid);
 receipt.nativeClosureWarm=initialWarm.value;receipt.image04ServingGateway={pid:gateway.pid,ready:readyBinding,warm:warmBinding,readyAndWarmValidatedBeforeWeb:true,genuineHumanApiProof:false};guard.assert();`;
http=change(http,ready,guarded,'HTTP-ready-and-warm-before-web-and-business');
http=change(http,"const response=await pending;assert(!response.error,'DA06_native_dependency_closure:'+JSON.stringify(response.error));return response.value;","const response=await pending;assert(!response.error,'DA06_native_dependency_closure:'+JSON.stringify(response.error));validateImage04Serving(response,gateway.pid);return response.value;",'HTTP-subsequent-warm-binding-guard');
http=change(http,'module.exports={start};','module.exports={start,validateImage04Serving};','HTTP-validator-review-export');
fs.writeFileSync(path.join(cross,prefix+'http.cjs'),http,{flag:'wx'});
fs.writeFileSync(path.join(cross,prefix+'gateway.cjs'),gateway);fs.writeFileSync(path.join(cross,prefix+'graph.cjs'),graph);
p.files.push({path:path.relative(root,path.join(cross,prefix+'http.cjs')).replaceAll('\\','/'),sha256:sha(http)});
for(const row of p.files)row.sha256=sha(fs.readFileSync(path.join(root,row.path)));for(const row of p.sourceOverlays)row.executedSHA256=sha(fs.readFileSync(path.join(root,row.selected)));
p.sourceTransformations.push(...changes);p.servingPath={graph:prefix+'graph.cjs',http:prefix+'http.cjs',child:prefix+'gateway.cjs',readyAndWarmMustAuthenticateExecutedDTOBeforeWeb:true,readyAndWarmActualProofExecuted:false};
fs.writeFileSync(packetPath,JSON.stringify(p,null,2)+'\n');
const descriptorPath=path.join(cross,prefix+'descriptor.json'),oldDescriptorSHA=sha(fs.readFileSync(descriptorPath)),d=JSON.parse(fs.readFileSync(descriptorPath));
for(const row of p.files)d.sourcePins[row.path]=row.sha256;const newPacketSHA=sha(fs.readFileSync(packetPath));d.sourcePins[path.relative(root,packetPath).replaceAll('\\','/')]=newPacketSHA;d.image04Admission.sha256=newPacketSHA;
fs.writeFileSync(descriptorPath,JSON.stringify(d,null,2)+'\n');const newDescriptorSHA=sha(fs.readFileSync(descriptorPath));
const commandPath=path.join(cross,prefix+'root.command.ps1'),command=fs.readFileSync(commandPath,'utf8').replace(sha(oldPacket),newPacketSHA).replace(oldDescriptorSHA,newDescriptorSHA);fs.writeFileSync(commandPath,command);
console.log(JSON.stringify({packetSHA256:newPacketSHA,descriptorSHA256:newDescriptorSHA,commandSHA256:sha(command),servingChild:prefix+'gateway.cjs',servingProofExecuted:false}));
