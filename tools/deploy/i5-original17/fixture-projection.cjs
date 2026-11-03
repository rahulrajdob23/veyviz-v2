'use strict';
// Test-fixture representation only: never use as a runtime comparison.
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),yaml=require('js-yaml');
const hash=x=>'sha256:'+crypto.createHash('sha256').update(x,'utf8').digest('hex');
function projectObject(value,at,records){
 if(Array.isArray(value))return value.map((v,i)=>projectObject(v,at+'/'+i,records));
 if(value===null||typeof value!=='object')return value;
 assert(Object.getPrototypeOf(value)===Object.prototype,'FIXTURE_NONPLAIN_OBJECT_REFUSED');
 const secret=value.kind==='Secret'&&(value.apiVersion===undefined||value.apiVersion==='v1');const out={};
 for(const [k,v] of Object.entries(value)){
  if(secret&&(k==='data'||k==='stringData')){
   assert(v&&typeof v==='object'&&!Array.isArray(v)&&Object.getPrototypeOf(v)===Object.prototype,'FIXTURE_SECRET_MAP_REQUIRED');
   out[k]={};for(const [name,raw] of Object.entries(v)){assert.equal(typeof raw,'string','FIXTURE_SECRET_SCALAR_REQUIRED');const digest=hash(raw);out[k][name]=digest;records.push({path:at+'/'+k+'/'+name,representation:'sha256-of-exact-utf8-scalar',digest});}
  }else out[k]=projectObject(v,at+'/'+k,records);
 }
 return out;
}
function projectYaml(text,at,records){assert.equal(typeof text,'string','FIXTURE_YAML_REQUIRED');const docs=yaml.loadAll(text,null,{schema:yaml.JSON_SCHEMA});return docs.map((x,i)=>yaml.dump(projectObject(x,at+'/'+i,records),{noRefs:true,lineWidth:-1})).join('---\n');}
function scan(value){
 if(typeof value==='string'){const check=(v,depth)=>{assert(!/-----BEGIN (?:[A-Z0-9 ]* )?PRIVATE KEY-----/.test(v),'FIXTURE_PRIVATE_KEY_MATERIAL_REFUSED');if(depth===3)return;for(const token of v.match(/[A-Za-z0-9+/]{80,}={0,2}/g)||[]){if(token.length%4)continue;const b=Buffer.from(token,'base64');if(b.toString('base64')===token)check(b.toString('utf8'),depth+1);}};check(value,0);return;}
 if(Array.isArray(value)){for(const x of value)scan(x);return;}if(value&&typeof value==='object')for(const x of Object.values(value))scan(x);
}
function project(input){
 const records=[];assert(input&&typeof input==='object','FIXTURE_INPUT_REQUIRED');const out={};
 for(const [name,value] of Object.entries(input)){
  if(name==='manifest.before.yaml'||name==='hooks.before.yaml'){out[name]=projectYaml(value,name,records);continue;}
  let v=JSON.parse(JSON.stringify(value));
  if(name==='stored-release.before.private.json'){assert(typeof v.manifest==='string'&&Array.isArray(v.hooks),'FIXTURE_RELEASE_SHAPE_REQUIRED');v.manifest=projectYaml(v.manifest,name+'/manifest',records);v.hooks=v.hooks.map((h,i)=>({...h,manifest:projectYaml(h.manifest,name+'/hooks/'+i+'/manifest',records)}));}
  out[name]=projectObject(v,name,records);
 }
 scan(out);return {fixtures:out,representation:{kind:'i5-secret-sha-projection-v1',byteOriginal:false,runtimeComparison:false,algorithm:'sha256-of-exact-utf8-scalar',secrets:records}};
}
function main(){
 const [inputArg,outArg]=process.argv.slice(2);assert(inputArg&&outArg&&path.isAbsolute(inputArg)&&path.isAbsolute(outArg),'FIXTURE_PATH_REQUIRED');const inputDir=path.resolve(inputArg),outDir=path.resolve(outArg);assert(inputDir.startsWith('/run/veyviz-private/')&&outDir.startsWith('/workspace/results/'),'FIXTURE_PATH_REFUSED');assert.equal(fs.realpathSync(inputDir),inputDir,'FIXTURE_INPUT_SYMLINK_REFUSED');assert.equal(fs.realpathSync(path.dirname(outDir)),path.dirname(outDir),'FIXTURE_OUTPUT_SYMLINK_REFUSED');
 const names=['values.before.json','manifest.before.yaml','hooks.before.yaml','stored-release.before.private.json','runtime.before.private.json'];const input={};for(const name of names){const file=path.join(inputDir,name),st=fs.lstatSync(file);assert(st.isFile()&&!st.isSymbolicLink(),'FIXTURE_INPUT_FILE_REFUSED');const raw=fs.readFileSync(file,'utf8');input[name]=name.endsWith('.yaml')?raw:JSON.parse(raw);}
 const result=project(input);assert(!fs.existsSync(outDir),'FIXTURE_OUTPUT_ALREADY_EXISTS');fs.mkdirSync(outDir,{mode:0o700});for(const [name,value] of Object.entries(result.fixtures))fs.writeFileSync(path.join(outDir,name),typeof value==='string'?value:JSON.stringify(value)+'\n',{flag:'wx',mode:0o600});fs.writeFileSync(path.join(outDir,'projection-representation.json'),JSON.stringify(result.representation,null,2)+'\n',{flag:'wx',mode:0o600});
}
if(require.main===module){try{main()}catch{process.stderr.write('FIXTURE_PROJECTION_FAILED\n');process.exitCode=1;}}
module.exports={project,projectObject,projectYaml};
