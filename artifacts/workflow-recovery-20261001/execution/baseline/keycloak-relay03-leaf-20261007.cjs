'use strict';
// TEST transport only: raw bytes; no HTTP parsing, credentials, container/network mutation or publication repair.
const assert=require('node:assert/strict'),net=require('node:net'),{spawn}=require('node:child_process');
const ipNumber=ip=>ip.split('.').reduce((n,b)=>(n*256)+Number(b),0);
function inSubnet(ip,cidr){const [base,bits]=String(cidr).split('/');return net.isIP(ip)===4&&net.isIP(base)===4&&/^\d+$/.test(bits)&&Number(bits)>=0&&Number(bits)<=32&&Math.floor(ipNumber(ip)/2**(32-Number(bits)))===Math.floor(ipNumber(base)/2**(32-Number(bits)));}
async function startOwnedRelay({owner,runId,network,hostPort,docker}){
 assert.equal(hostPort,50927);assert.equal(owner.kind,'keycloak');assert.match(owner.id,/^[a-f0-9]{64}$/);assert.match(owner.image,/@sha256:[a-f0-9]{64}$/);
 const dto=JSON.parse((await docker(['inspect',owner.id])).out)[0],image=JSON.parse((await docker(['image','inspect',owner.image])).out)[0],nw=JSON.parse((await docker(['network','inspect',network])).out)[0];
 assert.equal(dto.Id,owner.id);assert.equal(dto.Name,'/'+owner.name);assert.equal(dto.Config.Image,owner.image);assert.equal(dto.Config.Labels['veyviz.keycloak-upgrade.run-id'],runId);assert.equal(dto.Config.Labels['veyviz.keycloak-upgrade.kind'],'keycloak');assert.equal(dto.State.Running,true);assert.equal(dto.State.OOMKilled,false);assert.equal(dto.Image,image.Id);assert(image.RepoDigests.includes(owner.image));
 assert.deepEqual(Object.keys(dto.NetworkSettings.Networks),[network]);assert.equal(nw.Name,network);assert.equal(nw.Internal,true);assert.equal(nw.Labels['veyviz.keycloak-upgrade.run-id'],runId);
 const attached=dto.NetworkSettings.Networks[network],ip=attached.IPAddress;assert.equal(attached.NetworkID,nw.Id);assert.equal(nw.Containers[owner.id].Name,owner.name);assert.equal(nw.Containers[owner.id].IPv4Address,ip+'/'+attached.IPPrefixLen);assert(nw.IPAM.Config.some(c=>inSubnet(ip,c.Subnet)&&Number(c.Subnet.split('/')[1])===attached.IPPrefixLen));
 const stats={kind:'loopback-raw-wsl-nc-test-transport',dockerPublicationRepaired:false,host:'127.0.0.1',port:50927,ownerId:owner.id,imageDigest:owner.image,networkId:nw.Id,ip,maximumConnections:4,idleMs:5000,connectionMs:10000,accepted:0,rejected:0,childFailures:0,childTimings:[],childrenJoined:false,listenerClosed:false},active=new Set();let closing=false,closePromise;
 const server=net.createServer({allowHalfOpen:true},socket=>{
  if(closing||active.size>=4){stats.rejected++;socket.destroy();return;}
  const acceptedAt=Date.now(),child=spawn('wsl.exe',['-d','docker-desktop','-e','/usr/bin/nc','-n','-w','5',ip,'8080'],{shell:false,windowsHide:true,stdio:['pipe','pipe','pipe']});stats.accepted++;
  const sample={spawnMs:null,firstByteMs:null,exitCode:null,closeMs:null};stats.childTimings.push(sample);const record={child,socket,joined:null};active.add(record);let stopped=false;
  const stop=()=>{if(stopped)return;stopped=true;socket.destroy();child.stdin.end();child.stdout.destroy();};
  const lifetime=setTimeout(stop,10000);socket.setTimeout(5000,stop);socket.on('error',stop);socket.on('close',stop);child.stdin.on('error',stop);child.stdout.on('error',stop);child.stderr.on('error',()=>{});child.stderr.resume();
  child.once('spawn',()=>{sample.spawnMs=Date.now()-acceptedAt;});child.stdout.on('data',()=>{sample.firstByteMs??=Date.now()-acceptedAt;});
  record.joined=new Promise(resolve=>{child.once('error',()=>{stats.childFailures++;stop();});child.once('exit',code=>{sample.exitCode=Number.isInteger(code)?code:null;});child.once('close',code=>{sample.exitCode=Number.isInteger(code)?code:null;sample.closeMs=Date.now()-acceptedAt;if(code!==0)stats.childFailures++;clearTimeout(lifetime);stop();active.delete(record);resolve();});});
  socket.pipe(child.stdin);child.stdout.pipe(socket);
 });
 // Binding itself rejects occupied ports; there is no reuse-port or alternate address fallback.
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen({host:'127.0.0.1',port:50927,exclusive:true},()=>{server.removeListener('error',reject);resolve();});});
 server.on('error',()=>{stats.listenerError=true;void close().catch(()=>{});});
 function close(){if(closePromise)return closePromise;closing=true;closePromise=(async()=>{
  const serverClosed=new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()));const records=[...active];for(const r of records){r.socket.destroy();r.child.stdin.end();r.child.stdout.destroy();}
  let timer;try{await Promise.race([Promise.all([serverClosed,...records.map(r=>r.joined)]),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('relay_child_join_unproved')),10000);})]);assert.equal(active.size,0);stats.childrenJoined=true;stats.listenerClosed=true;return {...stats};}finally{clearTimeout(timer);}
 })();return closePromise;}
 return {stats,close};
}
module.exports={startOwnedRelay,inSubnet};
