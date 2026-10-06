'use strict';
// ROOT ONLY: restart the exact stopped failed-attempt PostgreSQL owner; no existing store/auth access.
const c=require('./keycloak-upgrade-common02-20261007.cjs'),{assert,fs,path,run,sha}=c;
const id='69aa997353ac0e5d63a5d46a9a95e7cd92e8876f7d9c3ff3324c5161ebc269d4',runId='26dfbbdb-6b87-4091-a625-c2e913e89a95',name='workflow-keycloak-upgrade-'+runId+'-postgres',image='docker.io/library/postgres@sha256:75adc2a65806c96bc0e59030230bfe3f1c1b0d6d8f8181a8913e2b8b53bdc166';
const receipt={kind:'keycloak-upgrade-readiness03-exact-owner-stdin-native-control',runId,id,completed:false,ownerInitiallyStopped:false,ownerFinallyStopped:false,existingStoreWrites:0,authRequests:0,cloudMutations:0};let admitted=false;
const out=path.join(__dirname,'keycloak-upgrade-readiness03-native-control-actual-20261007.json');
async function docker(args,options={}){const result=await run('docker',['--context','desktop-linux',...args],{timeout:20000,...options});assert(!result.expired&&result.code===0,'native_'+args[0]+'_failed');return result;}
async function inspect(){const dto=JSON.parse((await docker(['inspect',id])).out)[0];assert.equal(dto.Id,id);assert.equal(dto.Name,'/'+name);assert.equal(dto.Config.Image,image);assert.equal(dto.Config.Labels['veyviz.keycloak-upgrade.run-id'],runId);assert.equal(dto.Config.Labels['veyviz.keycloak-upgrade.kind'],'postgres');assert.equal(dto.HostConfig.Memory,192*1024*1024);return dto;}
async function query(interactive){await inspect();return run('docker',['--context','desktop-linux','exec',...(interactive?['--interactive']:[]),id,'psql','--no-psqlrc','--set','ON_ERROR_STOP=1','-U','upgrade_owner','-d','postgres','-At'],{input:'SHOW server_version_num;',timeout:10000});}
(async()=>{try{
 assert.equal(process.env.VYVIZ_NATIVE_KEYCLOAK_READINESS_CONTROL_GATE,'root-reviewed-exact-owner','root_gate');assert(!fs.existsSync(out),'immutable_actual_control_exists');
 const initial=await inspect();assert.equal(initial.State.Running,false);assert.equal(initial.State.OOMKilled,false);receipt.ownerInitiallyStopped=true;admitted=true;
 await docker(['start',id]);let ready=false;for(let n=0;n<30&&!ready;n++){const r=await query(true);ready=!r.expired&&r.code===0&&/^16\d{4}\s*$/.test(r.out);if(!ready)await new Promise(resolve=>setTimeout(resolve,500));}assert(ready,'same_owner_postgres16_ready');
 const missing=await query(false),fixed=await query(true);receipt.withoutInteractive={exitCode:missing.code,expired:missing.expired,stdoutBytes:Buffer.byteLength(missing.out),stderrBytes:missing.stderrBytes};receipt.withInteractive={exitCode:fixed.code,expired:fixed.expired,serverVersionNum:fixed.out.trim(),stderrBytes:fixed.stderrBytes};
 assert.equal(missing.code,0);assert.equal(missing.expired,false);assert.equal(missing.out.trim(),'');assert.equal(fixed.code,0);assert.equal(fixed.expired,false);assert.match(fixed.out.trim(),/^16\d{4}$/);receipt.completed=true;
}catch(e){receipt.error={name:e.name,code:e.code??'native_readiness03_control_failed'};process.exitCode=1;}finally{
 if(admitted){try{const dto=await inspect();if(dto.State.Running)await docker(['stop','--time','10',id]);assert.equal((await inspect()).State.Running,false);receipt.ownerFinallyStopped=true;}catch(e){receipt.stopError={name:e.name,code:e.code??'exact_owner_stop_failed'};receipt.completed=false;process.exitCode=1;}fs.writeFileSync(out,JSON.stringify(receipt,null,2),{flag:'wx'});console.log(JSON.stringify({completed:receipt.completed,ownerFinallyStopped:receipt.ownerFinallyStopped,receipt:out,sha256:sha(fs.readFileSync(out))}));}
}})();
