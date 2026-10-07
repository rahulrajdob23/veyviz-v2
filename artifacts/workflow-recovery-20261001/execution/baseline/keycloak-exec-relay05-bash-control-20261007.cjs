'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),net=require('node:net'),{spawn,execFileSync}=require('node:child_process');
const {boundedCopyScript}=require('./keycloak-exec-relay05-leaf-20261007.cjs'),bash='C:/Program Files/Git/bin/bash.exe',script=boundedCopyScript(),sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const request=Buffer.from([0,255,2,0,128,10,13,254,42]),reply=Buffer.from(Array.from({length:32768},(_,i)=>(i*131+17)&255)),sockets=new Set(),children=new Set();let activeCase,server,failed;
async function control(timeoutCase){
 const arrival=[],received=[];let replied=false,firstByteMs=null,stderr='',firstRequestMs=null;
 activeCase={accept(socket){sockets.add(socket);socket.on('error',()=>{});socket.on('close',()=>sockets.delete(socket));socket.on('data',chunk=>{arrival.push(chunk);const bytes=Buffer.concat(arrival);assert(bytes.length<=request.length);if(bytes.length===request.length&&!replied){assert.deepEqual(bytes,request);replied=true;firstRequestMs=Date.now()-started;if(!timeoutCase)setTimeout(()=>{socket.write(reply.subarray(0,8192));setTimeout(()=>socket.end(reply.subarray(8192)),10);},2350);}});}};
 const started=Date.now(),child=spawn(bash,['--noprofile','--norc','-c',script],{shell:false,windowsHide:true,stdio:['pipe','pipe','pipe']});children.add(child);let spawned=false,exited=false,exitCode=null;
 child.once('spawn',()=>{spawned=true;});child.once('exit',code=>{exited=true;exitCode=code;});child.stdin.on('error',()=>{});child.stderr.on('data',b=>stderr+=b.toString('utf8'));
 child.stdout.on('data',b=>{firstByteMs??=Date.now()-started;child.stdout.pause();received.push(b);setTimeout(()=>child.stdout.resume(),20);});
 const closed=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',code=>{children.delete(child);resolve(code);});});
 if(timeoutCase)child.stdin.write(request);else child.stdin.end(request);
 let timer;const code=await Promise.race([closed,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('bounded_Bash_control_join_deadline')),12500);})]).finally(()=>clearTimeout(timer));
 assert(spawned&&exited);assert.equal(code,exitCode);assert.equal(code,timeoutCase?124:0);assert.equal(replied,true,'request must reach real Bash TCP writer');assert.deepEqual(Buffer.concat(arrival),request);
 const joined=/relay_copy_join reader=(\d+) writer=(\d+) fd4=closed/.exec(stderr);assert(joined,'both actual Bash wait results required');const reader=Number(joined[1]),writer=Number(joined[2]);assert.notEqual(reader,127);assert.notEqual(writer,127);
 if(timeoutCase){assert.equal(Buffer.concat(received).length,0);assert(Date.now()-started>=8500&&Date.now()-started<12500);assert([0,143].includes(reader));assert([0,143].includes(writer));}else{assert.equal(reader,0);assert.equal(writer,0);assert.deepEqual(Buffer.concat(received),reply);assert(firstByteMs>=2200&&firstByteMs<5000);}
 for(const socket of [...sockets])socket.destroy();
 return{timeoutCase,exactScriptSha256:sha(script),requestBytes:request.length,requestSha256:sha(Buffer.concat(arrival)),responseBytes:Buffer.concat(received).length,responseSha256:sha(Buffer.concat(received)),firstRequestMs,firstByteMs,elapsedMs:Date.now()-started,parentExitCode:code,parentExited:true,parentClosed:true,readerWaitExit:reader,writerWaitExit:writer,dedicatedInputFdClosed:true,bothCopiersJoined:true};
}
async function main(){const out=path.join(__dirname,'keycloak-exec-relay05-bash-control-actual-20261007.json'),receipt={kind:'exact-relay05-real-MSYS2-Bash-control',passed:false,linuxRuntimeQualified:false,substitutedNodeCopier:false,keycloakStarts:0,containerMutations:0,dockerCalls:0,cases:[]};assert(!fs.existsSync(out));
 try{receipt.runtime=execFileSync(bash,['--noprofile','--norc','-c','printf "%s\\n" "$BASH_VERSION"; uname -s; /usr/bin/timeout --version | head -n 1'],{encoding:'utf8',windowsHide:true}).trim().split('\n');receipt.exactScriptSha256=sha(script);server=net.createServer({allowHalfOpen:true},socket=>activeCase.accept(socket));await new Promise((resolve,reject)=>{server.once('error',reject);server.listen({host:'127.0.0.1',port:8080,exclusive:true},resolve);});receipt.cases.push(await control(false));receipt.cases.push(await control(true));receipt.passed=true;
 }catch(error){failed=error;receipt.error={name:error.name,message:error.message};process.exitCode=1;
 }finally{for(const child of children){child.stdin.end();child.kill();}for(const socket of sockets)socket.destroy();if(server?.listening)await new Promise(resolve=>server.close(resolve));receipt.listenerClosed=!server?.listening;receipt.remainingControlChildren=children.size;fs.writeFileSync(out,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({passed:receipt.passed,linuxRuntimeQualified:false,receipt:out,sha256:sha(fs.readFileSync(out)),caseCount:receipt.cases.length,listenerClosed:receipt.listenerClosed,remainingControlChildren:receipt.remainingControlChildren,error:receipt.error}));}
 if(failed)throw failed;
}
main().catch(()=>{process.exitCode=1;});
