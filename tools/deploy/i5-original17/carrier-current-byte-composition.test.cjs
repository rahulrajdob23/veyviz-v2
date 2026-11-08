'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const source=fs.readFileSync(path.join(__dirname,'carrier-execution-fixture.cjs'),'utf8');
const start=source.indexOf('let valuesBytes=Buffer.from(JSON.stringify(values));'),end=source.indexOf("fs.writeFileSync(base+'/helm-release.decoded.json'",start);
assert(start>=0&&end>start);
const composition=source.slice(start,end),guards=source.match(/assert\.equal\(crypto\.createHash\('sha256'\)\.update\(valuesBytes\)[^;]+;/g);
assert.equal(guards?.length,1);
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function fixture(t,raw=Buffer.from('{ "kept": true }\n')){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'i5-current-values-'));t.after(()=>fs.rmSync(root,{recursive:true}));
  fs.mkdirSync(root+'/members');fs.writeFileSync(root+'/members/values.before.json',raw);
  const context=vm.createContext({fs,assert,Buffer,crypto,currentRun:true,privateRoot:root,projectedJson:JSON.stringify(JSON.parse(raw)),scope:{currentPrerequisite:{capture:{valuesSha256:hash(raw)}}}});
  vm.runInContext('const values=JSON.parse(projectedJson);',context);
  return {root,raw,context,run:()=>{vm.runInContext(composition+guards[0],context);return vm.runInContext('valuesBytes',context);}};
}
test('actual current carrier composition preserves authenticated whitespace and newline',t=>{
  const f=fixture(t);assert.deepEqual(f.run(),f.raw);assert.notEqual(hash(Buffer.from(JSON.stringify(JSON.parse(f.raw)))),hash(f.raw));
});
test('actual current byte guard rejects reserialization and one-byte mutation',t=>{
  for(const bytes of [Buffer.from('{"kept":true}'),Buffer.from('{ "kept": true } ')]){
    const f=fixture(t);fs.writeFileSync(f.root+'/members/values.before.json',bytes);assert.throws(f.run,/FIXTURE_CURRENT_VALUES_CHANGED/);
  }
});
test('actual current composition rejects semantic projection mismatch and linked members',t=>{
  const f=fixture(t);fs.writeFileSync(f.root+'/members/values.before.json','{"kept":false}\n');assert.throws(f.run,/FIXTURE_CURRENT_VALUES_PROJECTION_CHANGED/);
  const linked=fixture(t);fs.renameSync(linked.root+'/members',linked.root+'/original-members');fs.symlinkSync(linked.root+'/original-members',linked.root+'/members','dir');assert.throws(linked.run,/FIXTURE_CURRENT_VALUES_REFUSED/);
});
test('legacy carrier keeps its existing projected serialization',t=>{
  const f=fixture(t);f.context.currentRun=false;vm.runInContext(composition,f.context);assert.equal(vm.runInContext('valuesBytes.toString()',f.context),'{"kept":true}');
});
test('actual child failure log entry has a strict byte cap and marks oversized multibyte stderr',()=>{
  const begin=source.indexOf('function run(file,env,args=[]){'),finish=source.indexOf('\nfunction phaseHandoffFixture',begin);assert(begin>=0&&finish>begin);
  const writes=[],stderr='\ufffd'.repeat(1024*1024),context=vm.createContext({Buffer,assert,currentRun:true,privateRoot:'/owned',proof:'/proof',execution:0,process:{execPath:'node'},
    cp:{spawnSync:()=>({status:null,signal:'SIGTERM',error:{code:'ENOBUFS'},stderr})},
    fs:{writeFileSync:()=>{},lstatSync:()=>({isFile:()=>true,isSymbolicLink:()=>false}),appendFileSync:(file,bytes)=>{assert.equal(file,'/owned/selected-source.private.log');writes.push(bytes);}}});
  vm.runInContext(source.slice(begin,finish)+"\nrun('fixture',{});",context);
  assert.equal(writes.length,1);assert(writes[0].length<1024*1024);
  const log=writes[0].toString();assert(log.includes('SELECTED_CHILD_STDERR_TRUNCATED'));assert(log.includes('"truncated":true'));
  assert(log.includes('"status":null')&&log.includes('"signal":"SIGTERM"')&&log.includes('"spawnCode":"ENOBUFS"'));
});
