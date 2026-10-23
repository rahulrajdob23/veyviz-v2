'use strict';
// One read-only cold check against the retained, digest-pinned Keycloak owner.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { spawn } = require('node:child_process'), { createHash } = require('node:crypto');
const dir = __dirname, root = path.resolve(dir, '../../../..');
const mainFile = process.argv[2], runtimeFile = process.argv[3];
if (!mainFile || !runtimeFile || !path.isAbsolute(mainFile) || !path.isAbsolute(runtimeFile)) throw new Error('exact absolute new main/runtime receipt paths required');
const parents = { main: JSON.parse(fs.readFileSync(mainFile)), runtime: JSON.parse(fs.readFileSync(runtimeFile)) };
const id = parents.main.id, name = parents.runtime.containerName;
const image = 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/keycloak@sha256:a8ef580d1b49bab60215a97131248447a720cec14e1c9e4b9789cfb1b47ea45f';
const realms = [`native-${id.slice(0, 8)}-off`, `native-${id.slice(0, 8)}-new`];
const pins = ['services/iam/src/clients/keycloak-admin.service.ts','services/iam/dist/clients/keycloak-admin.service.js','services/iam/src/domain/keycloak-provisioner.service.ts','services/iam/dist/domain/keycloak-provisioner.service.js','services/iam/src/iam.controller.ts','services/iam/dist/iam.controller.js','services/tenancy/src/iam-identity-provisioner.ts','services/tenancy/dist/iam-identity-provisioner.js'];
const sha = x => createHash('sha256').update(x).digest('hex'), fileSha = p => sha(fs.readFileSync(p));
const receipt = path.join(dir, `customer-native-policy-keycloak-cold-${new Date().toISOString().replaceAll(':','-')}-${id}.json`);
const proof = { status:'pending', fixtureId:id, container:name, imageDigest:image.split('@')[1], realms, reads:0, writes:0, checks:[], parentReceipts:{} };
let started = false, user, password, session;
function ok(v, code) { if (!v) throw Object.assign(new Error(code), { code }); }
function check(name, detail={}) { proof.checks.push({ name, passed:true, ...detail }); }
function run(cmd,args,timeout=20000) { return new Promise((resolve,reject)=>{ const p=spawn(cmd,args,{cwd:root,windowsHide:true,stdio:['ignore','pipe','pipe']}); let out=''; const t=setTimeout(()=>{p.kill();},timeout); p.stdout.on('data',b=>out+=b); p.once('error',reject); p.once('close',code=>{clearTimeout(t);resolve({code,out});}); }); }
async function get(p) { const r=await session.request(p); proof.reads++; ok(r.status===200,`owner_read_${r.status}`); return r.json(); }
async function snap(realm) {
  const r=encodeURIComponent(realm), realmDto=await get(`realms/${r}`);
  const clients=await get(`realms/${r}/clients?clientId=hub-mobile-native-direct`);
  ok(Array.isArray(clients)&&clients.length===1,`native_client_count_${realm}`);
  const c=clients[0], scopes=await get(`realms/${r}/clients/${encodeURIComponent(c.id)}/default-client-scopes`), countDto=await get(`realms/${r}/users/count`);
  const count=Number(countDto?.count ?? countDto);
  ok(c.enabled===true&&c.publicClient===false&&c.directAccessGrantsEnabled===true&&c.serviceAccountsEnabled===false,`native_config_${realm}`);
  ok(Array.isArray(scopes)&&scopes.some(s=>s.name==='basic'),`basic_scope_${realm}`);
  ok(count===(realm.endsWith('-off')?0:1),`user_count_${realm}`);
  return { realm:{realmName:realm,enabled:realmDto.enabled}, client:{id:c.id,clientId:c.clientId,enabled:c.enabled,publicClient:c.publicClient,directAccessGrantsEnabled:c.directAccessGrantsEnabled,serviceAccountsEnabled:c.serviceAccountsEnabled}, scopes:scopes.map(s=>({name:s.name,protocol:s.protocol})).sort((a,b)=>a.name.localeCompare(b.name)), count };
}
(async()=>{
  try {
    ok(process.env.VYVIZ_NATIVE_KEYCLOAK_RUN_GATE==='ready','gate_not_ready');
    const mainPath=mainFile, runPath=runtimeFile, m=JSON.parse(fs.readFileSync(mainPath)), rt=JSON.parse(fs.readFileSync(runPath));
    ok(m.status==='pass'&&m.checks?.length===5&&m.id===id,'main_receipt_mismatch');
    ok(rt.completed===true&&rt.cleanup?.stopped===true&&rt.imageDigest===image.split('@')[1],'runtime_receipt_mismatch');
    proof.parentReceipts={main:{file:mainFile,sha256:fileSha(mainPath),helperSha:m.helperSha},runtime:{file:runtimeFile,sha256:fileSha(runPath)}};
    proof.sourcePins={}; for(const p of pins){const k=p.replaceAll('/','\\'); ok(m.pins?.[k]===fileSha(path.join(root,p)),`source_pin_${path.basename(p)}`); proof.sourcePins[k]=m.pins[k];}
    proof.hostFreeBytes=os.freemem(); ok(proof.hostFreeBytes>=512*1024*1024,'host_memory_gate');
    if(proof.hostFreeBytes<1536*1024*1024){const vm=await run('wsl.exe',['-d','docker-desktop','-e','cat','/proc/meminfo'],10000), x=/^MemAvailable:\s+(\d+) kB/m.exec(vm.out); proof.dockerVmAvailableBytes=x?Number(x[1])*1024:null; ok(vm.code===0&&proof.dockerVmAvailableBytes>=1536*1024*1024,'docker_vm_memory_gate');}
    const ins=await run('docker',['inspect',name]); ok(ins.code===0,'inspect_failed'); const c=JSON.parse(ins.out)[0];
    ok(c.Name===`/${name}`&&c.State.Status==='exited'&&c.Config.Image===image,'container_identity');
    ok(c.HostConfig.Memory===805306368&&c.Mounts.length===0,'container_limits');
    const bind=c.HostConfig.PortBindings['8080/tcp']; ok(bind?.length===1&&bind[0].HostIp==='127.0.0.1','loopback_binding');
    const e=Object.fromEntries(c.Config.Env.map(x=>[x.slice(0,x.indexOf('=')),x.slice(x.indexOf('=')+1)])); user=e.KC_BOOTSTRAP_ADMIN_USERNAME; password=e.KC_BOOTSTRAP_ADMIN_PASSWORD;
    ok(user&&password&&e.JAVA_OPTS_KC_HEAP==='-Xms384m -Xmx384m'&&e.KC_HTTP_RELATIVE_PATH==='/keycloak','bootstrap_config');
    const ii=await run('docker',['image','inspect',c.Image]); ok(ii.code===0&&JSON.parse(ii.out)[0].RepoDigests.includes(image),'digest_mismatch');
    proof.port=Number(bind[0].HostPort); check('stopped owner, limits, loopback-only port, and pinned image verified');
    const st=await run('docker',['start',name]); ok(st.code===0,'start_failed'); started=true;
    const base=`http://127.0.0.1:${proof.port}/keycloak`, ready=`${base}/realms/master/.well-known/openid-configuration`; let isReady=false;
    for(let n=0;n<75&&!isReady;n++){try{const r=await fetch(ready,{signal:AbortSignal.timeout(2000)});isReady=r.status===200;}catch{} if(!isReady)await new Promise(r=>setTimeout(r,1000));}
    ok(isReady,'readiness_timeout');
    for(const k of Object.keys(process.env)) if(/^(KEYCLOAK_|KC_)/i.test(k)) delete process.env[k];
    Object.assign(process.env,{KEYCLOAK_BASE_URL:base,KEYCLOAK_ADMIN:user,KEYCLOAK_ADMIN_USERNAME:user,KEYCLOAK_ADMIN_PASSWORD:password});
    const {KeycloakAdminService}=require(path.join(root,'services/iam/dist/clients/keycloak-admin.service.js')); session=await new KeycloakAdminService().openAdminSession();
    const before={}; for(const r of realms) before[r]=await snap(r); const after={}; for(const r of realms) after[r]=await snap(r);
    const bh=sha(JSON.stringify(before)), ah=sha(JSON.stringify(after)); ok(bh===ah,'readonly_snapshot_changed');
    proof.beforeSha256=bh; proof.afterSha256=ah; proof.realmSummary=Object.fromEntries(realms.map(r=>[r,{nativeClient:before[r].client.clientId,defaultScopes:before[r].scopes.map(s=>s.name),userCount:before[r].count}]));
    check('read-only tenant-scoped realm/client/scope/count snapshots match before and after',{reads:proof.reads}); proof.status='pass';
  } catch(e) { proof.status='fail'; proof.error={name:String(e?.name||'Error'),code:/^[A-Za-z0-9_:./ -]{1,120}$/.test(String(e?.code||''))?String(e.code):'cold_failed'}; process.exitCode=1; }
  finally { if(started){const s=await run('docker',['stop','--time','10',name],20000).catch(()=>({code:1})); proof.cleanup={stopped:s.code===0,removed:false,otherContainersTouched:false,volumesTouched:false}; if(s.code!==0){proof.status='fail';process.exitCode=1;}} else proof.cleanup={stopped:false,removed:false,otherContainersTouched:false,volumesTouched:false}; user=undefined; password=undefined; proof.stage=proof.status==='pass'&&proof.cleanup.stopped?'complete_cold_stopped':'cold_failed'; fs.writeFileSync(receipt,JSON.stringify(proof,null,2),{flag:'wx'}); console.log(JSON.stringify({status:proof.status,stage:proof.stage,receipt:path.basename(receipt),reads:proof.reads,checks:proof.checks.length,stopped:proof.cleanup.stopped})); }
})();
