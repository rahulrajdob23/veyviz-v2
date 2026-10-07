'use strict';
const c=require('./keycloak-upgrade-common02-20261007.cjs'),{fs,path,sha,assert,run,crypto}=c;
(async()=>{
 const prior=JSON.parse(fs.readFileSync(path.join(__dirname,'keycloak-exec-relay09-native-control-actual-20261007.json'))),retained=JSON.parse(fs.readFileSync(path.join(__dirname,'keycloak-upgrade-51d4c55c-cf36-42c7-9ff8-027048b8da25-runtime.json'))),owners=[];
 for(const owner of retained.owners){const result=await run('docker',['--context','desktop-linux','inspect',owner.id]);assert(!result.expired&&result.code===0);const dto=JSON.parse(result.out)[0];assert.equal(dto.Id,owner.id);assert.equal(dto.State.Running,false);const expected=prior.ownerStoreCustody.find(o=>o.ownerId===owner.id),host=dto.HostConfig,matching=[];
  for(const field of Object.keys(host).filter(k=>Array.isArray(host[k])&&host[k].length===0)){const changed={...host,[field]:null};if(sha(JSON.stringify(changed))===expected.hostConfigSha256)matching.push({field,oldValue:null,newValue:[],oldSHA256:expected.hostConfigSha256,newSHA256:sha(JSON.stringify(host))});}
  owners.push({ownerId:owner.id,kind:owner.kind,expectedHostConfigSHA256:expected.hostConfigSha256,currentHostConfigSHA256:sha(JSON.stringify(host)),singleEmptyArrayToNullMatches:matching,imageExact:dto.Image===expected.imageId,mountsExact:sha(JSON.stringify(dto.Mounts))===expected.mountsSha256,environmentExact:sha(JSON.stringify(dto.Config.Env))===expected.environmentSha256,stopped:true});
 }
 console.log(JSON.stringify({kind:'bounded-native-null-array-preimage-control',owners},null,2));
})().catch(e=>{console.error(JSON.stringify({name:e.name,code:e.code??'bounded_control_failed'}));process.exitCode=1;});
