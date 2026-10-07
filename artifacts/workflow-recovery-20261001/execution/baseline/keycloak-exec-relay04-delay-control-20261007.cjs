'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto'),net=require('node:net'),cp=require('node:child_process');
const originalSpawn=cp.spawn,reply=Buffer.from(Array.from({length:32768},(_,i)=>(i*131+17)&255));
const worker="const net=require('node:net'),s=net.connect(Number(process.argv[1]),'127.0.0.1');process.stdin.pipe(s);s.pipe(process.stdout);s.once('close',()=>process.exit(0));";
const fakeSpawn=(command,args,options)=>{assert.equal(command,'docker');assert.deepEqual(args.slice(0,4),['--context','desktop-linux','exec','-i']);return originalSpawn(process.execPath,['-e',worker,String(origin.address().port)],options);};
cp.spawn=fakeSpawn;
const {startOwnedRelay,boundedCopyScript}=require('./keycloak-exec-relay04-leaf-20261007.cjs');
const network='relay04-test-network',owner={kind:'keycloak',id:'a'.repeat(64),name:'relay04-test-keycloak',image:'registry.invalid/keycloak@sha256:'+'b'.repeat(64)},imageId='sha256:'+'c'.repeat(64),ip='172.20.0.3',runId='relay04-test-run';
async function docker(args){let value;if(args[0]==='inspect')value={Id:owner.id,Name:'/'+owner.name,Config:{Image:owner.image,Labels:{'veyviz.keycloak-upgrade.run-id':runId,'veyviz.keycloak-upgrade.kind':'keycloak'}},State:{Running:true,OOMKilled:false},Image:imageId,NetworkSettings:{Networks:{[network]:{NetworkID:'d'.repeat(64),IPAddress:ip,IPPrefixLen:24}}}};else if(args[0]==='image')value={Id:imageId,RepoDigests:[owner.image]};else if(args[0]==='network')value={Id:'d'.repeat(64),Name:network,Internal:true,Labels:{'veyviz.keycloak-upgrade.run-id':runId},Containers:{[owner.id]:{Name:owner.name,IPv4Address:ip+'/24'}},IPAM:{Config:[{Subnet:'172.20.0.0/24'}]}};else throw Error('unexpected fake docker command');return{out:JSON.stringify([value]),code:0,expired:false};}
const origin=net.createServer({allowHalfOpen:true},socket=>{const req=[];socket.on('data',b=>req.push(b));socket.on('end',()=>{setTimeout(()=>{socket.write(reply.subarray(0,8192));setTimeout(()=>socket.end(reply.subarray(8192)),10);},2350);});});
let relay;
async function main(){try{
 assert.match(boundedCopyScript(),/timeout --signal=TERM --kill-after=1s 9s/);assert.match(boundedCopyScript(),/exec 3<&-; exec 3>&-/);assert.match(boundedCopyScript(),/wait \"\$reader_pid\"/);assert.match(boundedCopyScript(),/wait \"\$writer_pid\"/);
 await new Promise((resolve,reject)=>{origin.once('error',reject);origin.listen(0,'127.0.0.1',resolve);});
 relay=await startOwnedRelay({owner,runId,network,hostPort:50927,docker});
 const request=Buffer.from([0,255,2,0,128,10,13,254,42]),started=Date.now(),received=[];let firstByteMs=null;
 await new Promise((resolve,reject)=>{const client=net.connect({host:'127.0.0.1',port:50927},()=>client.end(request));client.on('data',chunk=>{firstByteMs??=Date.now()-started;client.pause();received.push(chunk);setTimeout(()=>client.resume(),20);});client.on('error',reject);client.on('close',hadError=>hadError?reject(Error('client_socket_error')):resolve());});
 const actual=Buffer.concat(received),stats=await relay.close();relay=null;assert.deepEqual(actual,reply);assert(firstByteMs>2200&&firstByteMs<5000);assert.equal(stats.accepted,1,JSON.stringify(stats));assert.equal(stats.childFailures,0);assert.equal(stats.childrenJoined,true);assert.equal(stats.listenerClosed,true);assert.equal(stats.childTimings.length,1,JSON.stringify(stats));const timing=stats.childTimings[0];assert(timing.parentExited&&timing.parentClosed&&timing.exitCode===0);assert(timing.spawnMs>=0&&timing.firstByteMs>2200&&timing.closeMs>timing.firstByteMs);
 console.log(JSON.stringify({kind:'keycloak-exec-relay04-local-delayed-binary-eof-backpressure-control',requestBytes:request.length,replyBytes:actual.length,replySha256:crypto.createHash('sha256').update(actual).digest('hex'),firstByteMs,childTiming:timing,clientHalfClosePreserved:true,backpressurePauseResume:true,parentAndCopyChildJoined:stats.childrenJoined,listenerClosed:stats.listenerClosed}));
}finally{if(relay)await relay.close();origin.close();cp.spawn=originalSpawn;}}
main().catch(error=>{console.error(error.name+': '+error.message);process.exitCode=1;});
