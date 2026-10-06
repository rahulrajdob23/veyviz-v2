'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{Linter}=require('eslint'),vm=require('node:vm');
const root=path.resolve(__dirname,'../../../..'),sha=b=>crypto.createHash('sha256').update(b).digest('hex'),linter=new Linter(),issues=[];
const files=fs.readdirSync(__dirname).filter(f=>f.startsWith('C01-C02-native-')&&f.endsWith('.cjs'));
for(const name of files){const code=fs.readFileSync(path.join(__dirname,name),'utf8');new vm.Script(require('node:module').wrap(code),{filename:name});for(const row of linter.verify(code,{parserOptions:{ecmaVersion:2022,sourceType:'script'},env:{es2022:true,node:true},rules:{'no-undef':'error'}}))if(row.severity===2)issues.push({file:name,line:row.line,message:row.message});}
assert.deepEqual(issues,[]);
const main=fs.readFileSync(path.join(__dirname,'C01-C02-native-prefix-main-20261006.cjs'),'utf8'),worker=fs.readFileSync(path.join(__dirname,'C01-C02-native-worker-20261006.cjs'),'utf8');
assert(main.includes("process.env.C01_C02_RUNTIME_LEASE,'exclusive'"));assert(worker.includes("['1'],true"));assert(!worker.includes('rejectUnauthorized: false'));assert(!main.includes('.fulfill('));
const frozenFile=path.join(__dirname,'C01-C02-native-prefix-freeze-20261006.json'),frozen=JSON.parse(fs.readFileSync(frozenFile));
for(const[file,expected]of Object.entries(frozen.pins))assert.equal(sha(fs.readFileSync(path.join(root,file))),expected,file);
const receipt={kind:'C01-C02-native-prefix-preparation-check',at:new Date().toISOString(),syntaxAndNoUndef:true,helpers:files.length,sourcePins:Object.keys(frozen.pins).length,freezeSHA:sha(fs.readFileSync(frozenFile)),ownerWrites:0,authFlows:0,runtimeLaunches:0,fullChainReady:false,checks:['strict source freeze','root-only partial lease gate','compiled configuration required in worker','no mocked product response helper'],runtimeAcceptanceClaimed:false};
const file=path.join(__dirname,'C01-C02-native-prefix-preparation-check-20261006.json');fs.writeFileSync(file,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({artifact:path.relative(root,file),sha256:sha(fs.readFileSync(file)),...receipt}));
