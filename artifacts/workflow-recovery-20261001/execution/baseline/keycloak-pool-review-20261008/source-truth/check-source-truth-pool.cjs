'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../../../../../..'),yaml=require(path.join(root,'node_modules/yaml'));
const source='09efa595d80101aa2a90ea3be3b3f02696d3689c';
const native='deploy/k8s/overlays/env/cost-cell/kustomization.yaml',template='deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',generator='tools/deploy/render-helm-runtime-bundle.mjs';
const sha=value=>crypto.createHash('sha256').update(value).digest('hex'),location=(variant,file)=>path.join(__dirname,variant,file),chart=variant=>location(variant,'deploy/helm/veyviz-hub');
const nativeFile=location('patched',native),templateFile=location('patched',template),candidateNative=fs.readFileSync(nativeFile,'utf8'),candidateTemplate=fs.readFileSync(templateFile,'utf8');
for(const file of [native,template,generator])assert.equal(fs.readFileSync(location('original',file),'utf8'),cp.execFileSync('git',['show',source+':'+file],{cwd:root,encoding:'utf8',maxBuffer:4000000}));
assert.equal(sha(fs.readFileSync(location('original',generator))),sha(fs.readFileSync(location('patched',generator))),'existing generator must stay unchanged');
const index=path.resolve(root,cp.execFileSync('git',['rev-parse','--git-path','index'],{cwd:root,encoding:'utf8'}).trim()),indexBefore=sha(fs.readFileSync(index));
const pool={KC_DB_POOL_INITIAL_SIZE:'1',KC_DB_POOL_MIN_SIZE:'1',KC_DB_POOL_MAX_SIZE:'10'},annotation='checksum.veyviz.com/configmap-keycloak-config';
function generate(variant,phase){
 const result=cp.spawnSync(process.execPath,[location(variant,generator),'--source','deploy/k8s/overlays/env/cost-cell','--profile','cost-cell','--out',template],{encoding:'utf8',timeout:60000,maxBuffer:1000000,windowsHide:true});
 fs.writeFileSync(path.join(__dirname,phase+'-generator.log'),(result.stdout||'')+(result.stderr||''));
 assert.equal(result.status,0,'generator failed: inspect '+phase+'-generator.log');
 console.log('PASS existing generator: '+phase);
}
function render(variant,phase){
 const result=cp.spawnSync('helm',['template','veyviz-staging',chart(variant),'--namespace','veyviz-staging','--values',path.join(chart(variant),'veyviz-staging-premium-shared-cost.yaml'),'--set','internalHttpPki.enabled=false'],{encoding:'utf8',timeout:30000,maxBuffer:5000000,windowsHide:true});
 fs.writeFileSync(path.join(__dirname,phase+'-helm.stderr.log'),result.stderr||'');assert.equal(result.status,0,'Helm render failed: inspect '+phase+'-helm.stderr.log');
 const resources=result.stdout.split(/^---\s*$/m).filter(text=>text.trim()).map(text=>({text,parsed:yaml.parse(text)})).filter(r=>r.parsed);
 const map=new Map(),occurrences=new Map();for(const resource of resources){const key=resource.parsed.kind+'/'+resource.parsed.metadata.name,count=(occurrences.get(key)||0)+1;occurrences.set(key,count);map.set(count===1?key:key+'#'+count,resource);}assert.equal(map.size,resources.length,'every rendered document must be compared');return map;
}
function validate(resources,expected){
 const config=resources.get('ConfigMap/keycloak-config').parsed,deployment=resources.get('Deployment/keycloak').parsed;
 for(const [key,value]of Object.entries(expected))assert.equal(config.data[key],value,key+' must be an exact string');
 assert(!Object.hasOwn(deployment.spec.template.metadata.annotations,'checksum.veyviz.com/keycloak-db-pool'),'no separate pool checksum mechanism');
 const checksum=deployment.spec.template.metadata.annotations[annotation];assert.match(checksum,/^sha256:[a-f0-9]{64}$/);return {config,deployment,checksum};
}
try{
 generate('original','original');assert.equal(fs.readFileSync(location('original',template),'utf8'),cp.execFileSync('git',['show',source+':'+template],{cwd:root,encoding:'utf8',maxBuffer:4000000}),'original source must regenerate exact committed template');
 generate('patched','candidate');assert.equal(fs.readFileSync(templateFile,'utf8'),candidateTemplate,'candidate regeneration must be deterministic');
 const before=render('original','original'),after=render('patched','candidate'),candidate=validate(after,pool),changed=[];
 assert.equal(before.size,after.size);for(const [key,value]of before){assert(after.has(key));if(value.text!==after.get(key).text)changed.push(key);}
 assert.deepEqual(changed.sort(),['ConfigMap/keycloak-config','Deployment/keycloak'].sort());
 const config=structuredClone(candidate.config);for(const key of Object.keys(pool))delete config.data[key];assert.deepEqual(config,before.get('ConfigMap/keycloak-config').parsed);
 const deployment=structuredClone(candidate.deployment);deployment.spec.template.metadata.annotations[annotation]=before.get('Deployment/keycloak').parsed.spec.template.metadata.annotations[annotation];assert.deepEqual(deployment,before.get('Deployment/keycloak').parsed,'all other Keycloak deployment fields, including strategy, must stay unchanged');
 assert.notEqual(candidate.checksum,before.get('Deployment/keycloak').parsed.spec.template.metadata.annotations[annotation]);
 const variations=[];
 for(const [key,value]of Object.entries(pool)){
  const next=String(Number(value)+1),needle=key+": '"+value+"'";assert.equal(candidateNative.split(needle).length,2);fs.writeFileSync(nativeFile,candidateNative.replace(needle,key+": '"+next+"'"));
  generate('patched',key);const resources=render('patched',key),variation=validate(resources,{...pool,[key]:next});assert.notEqual(variation.checksum,candidate.checksum,'existing generated checksum must change with '+key);
  for(const [name,resource]of after)if(!['ConfigMap/keycloak-config','Deployment/keycloak'].includes(name))assert.equal(resources.get(name).text,resource.text);
  variations.push({field:key,changedTo:next,checksum:variation.checksum});
 }
 fs.writeFileSync(nativeFile,candidateNative);fs.writeFileSync(templateFile,candidateTemplate);
 const result={kind:'authoritative-source-and-generated-Keycloak-pool-check',capturedAt:new Date().toISOString(),source,sourceFiles:[native,template],generatorUnchanged:true,originalRegeneratesExactly:true,candidateRegeneratesExactly:true,pool,effectivePoolFieldsAreStrings:true,existingChecksum:candidate.checksum,existingChecksumChangesForEachField:variations,noCustomChecksum:true,resources:after.size,changedResources:changed,unrelatedResourcesByteEquivalent:after.size-2,preExistingDuplicateService:'runtime-config-controller: both rendered documents compared',allOtherKeycloakDeploymentFieldsPreserved:true,publicTestOnlyOverrides:{'internalHttpPki.enabled':false},nativeSHA256:sha(candidateNative),templateSHA256:sha(candidateTemplate),generatorSHA256:sha(fs.readFileSync(location('patched',generator))),checkSHA256:sha(fs.readFileSync(__filename)),primaryIndexBefore:indexBefore,primaryIndexAfter:sha(fs.readFileSync(index)),deploymentActions:0,acceptanceAwarded:false};
 assert.equal(result.primaryIndexAfter,indexBefore);fs.writeFileSync(path.join(__dirname,'source-truth-chart-check.actual.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result));
}finally{fs.writeFileSync(nativeFile,candidateNative);fs.writeFileSync(templateFile,candidateTemplate);}
