'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../../../../..'),yaml=require(path.join(root,'node_modules/yaml'));
const source='09efa595d80101aa2a90ea3be3b3f02696d3689c',relative='deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml';
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
const chart=variant=>path.join(__dirname,variant,'deploy/helm/veyviz-hub');
const file=path.join(__dirname,'patched',relative),original=fs.readFileSync(path.join(__dirname,'original',relative),'utf8'),patched=fs.readFileSync(file,'utf8');
assert.equal(original,cp.execFileSync('git',['show',source+':'+relative],{cwd:root,encoding:'utf8',maxBuffer:4000000}));
const index=path.resolve(root,cp.execFileSync('git',['rev-parse','--git-path','index'],{cwd:root,encoding:'utf8'}).trim()),indexBefore=sha(fs.readFileSync(index));
const annotation='checksum.veyviz.com/keycloak-db-pool';
const pool={KC_DB_POOL_INITIAL_SIZE:'1',KC_DB_POOL_MIN_SIZE:'1',KC_DB_POOL_MAX_SIZE:'10'};
function render(variant){
 const result=cp.spawnSync('helm',['template','veyviz-staging',chart(variant),'--namespace','veyviz-staging','--values',path.join(chart(variant),'veyviz-staging-premium-shared-cost.yaml'),'--set','internalHttpPki.enabled=false'],{encoding:'utf8',timeout:30000,maxBuffer:5000000,windowsHide:true});
 fs.writeFileSync(path.join(__dirname,variant+'-helm.stderr.log'),result.stderr||'');
 assert.equal(result.status,0,'helm template failed: inspect retained stderr');
 return new Map(result.stdout.split(/^---\s*$/m).filter(text=>text.trim()).map(text=>({text,parsed:yaml.parse(text)})).filter(resource=>resource.parsed).map(resource=>[resource.parsed.kind+'/'+resource.parsed.metadata.name,resource]));
}
function validate(resources,expected){
 const config=resources.get('ConfigMap/keycloak-config').parsed,deployment=resources.get('Deployment/keycloak').parsed;
 for(const [key,value] of Object.entries(expected))assert.equal(config.data[key],value,key+' must be an exact string');
 const actual=Object.fromEntries(Object.keys(expected).sort().map(key=>[key,config.data[key]]));
 const checksum=deployment.spec.template.metadata.annotations[annotation];
 assert.equal(checksum,sha(JSON.stringify(actual)),'checksum must hash the rendered pool fields');
 return {config,deployment,checksum};
}
try{
 const before=render('original'),after=render('patched'),candidate=validate(after,pool),changed=[];
 assert.equal(before.size,after.size);
 for(const [key,value]of before){assert(after.has(key),'resource removed');if(value.text!==after.get(key).text)changed.push(key);}
 assert.deepEqual(changed.sort(),['ConfigMap/keycloak-config','Deployment/keycloak'].sort());
 const config=structuredClone(candidate.config);for(const key of Object.keys(pool))delete config.data[key];assert.deepEqual(config,before.get('ConfigMap/keycloak-config').parsed);
 const deployment=structuredClone(candidate.deployment);delete deployment.spec.template.metadata.annotations[annotation];assert.deepEqual(deployment,before.get('Deployment/keycloak').parsed,'all existing deployment fields, including strategy, must remain unchanged');
 const variations=[];
 for(const [key,value]of Object.entries(pool)){
  const next=String(Number(value)+1),needle='"'+key+'" "'+value+'"';assert.equal(patched.split(needle).length,2);
  fs.writeFileSync(file,patched.replace(needle,'"'+key+'" "'+next+'"'));
  const resources=render('patched'),variation=validate(resources,{...pool,[key]:next});assert.notEqual(variation.checksum,candidate.checksum);
  for(const [name,resource]of after)if(!['ConfigMap/keycloak-config','Deployment/keycloak'].includes(name))assert.equal(resources.get(name).text,resource.text);
  variations.push({field:key,changedTo:next,checksum:variation.checksum});
 }
 fs.writeFileSync(file,patched);
 const result={kind:'focused-real-Helm-Keycloak-pool-check',capturedAt:new Date().toISOString(),source,helm:cp.execFileSync('helm',['version','--short'],{encoding:'utf8'}).trim(),publicTestOnlyOverrides:{'internalHttpPki.enabled':false},pkiScope:'Offline genCA is nondeterministic; disabled identically for comparison, no PKI source change or live preservation proof.',resources:after.size,changedResources:changed,unrelatedResourcesByteEquivalent:after.size-2,allPoolValuesExactStrings:true,checksumHashesActualFields:true,checksum:candidate.checksum,variations,rollingStrategyPreserved:true,originalSHA256:sha(original),patchedSHA256:sha(patched),checkSHA256:sha(fs.readFileSync(__filename)),primaryIndexBefore:indexBefore,primaryIndexAfter:sha(fs.readFileSync(index)),deploymentActions:0,acceptanceAwarded:false};
 assert.equal(result.primaryIndexAfter,indexBefore);
 fs.writeFileSync(path.join(__dirname,'chart-check.actual.json'),JSON.stringify(result,null,2)+'\n');
 console.log(JSON.stringify(result));
}finally{fs.writeFileSync(file,patched);}
