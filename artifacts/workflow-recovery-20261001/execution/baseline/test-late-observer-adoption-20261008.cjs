const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const helper=path.join(__dirname,'adopt-signing-byte-reuse-observer-20261008-v07.cjs'),sha=b=>crypto.createHash('sha256').update(b).digest('hex'),pin=p=>({path:p,sha256:sha(fs.readFileSync(p))}),write=(p,v)=>fs.writeFileSync(p,typeof v==='string'?v:JSON.stringify(v,null,2)+'\n'),json=(p,v)=>{write(p,v);return pin(p)};
function fixture(root){
 const file=(name,body)=>{const p=path.join(root,name);write(p,body);return p};
 const sourceCommit='a'.repeat(40),collector=file('observer-source.cjs','// local source pin\n'),executable=file('node.exe.fixture','local executable pin\n');
 const planPath=path.join(root,'observer-plan.json'),custodyPath=path.join(root,'custody.json'),originalPath=path.join(root,'prior.json'),cachePath=path.join(root,'cache.json'),sourcePath=path.join(root,'source.json'),guardPath=file('guard.mjs','// guard pin\n'),executorPath=file('executor.ps1','// executor pin\n'),validatorPath=file('validator.ps1','// validator pin\n'),corePath=file('core.ps1','// core pin\n');
 const observerPlan={collector,collectorSHA256:sha(fs.readFileSync(collector)),sourceCommit,output:path.join(root,'journal.jsonl'),stopPath:path.join(root,'stop')};
 const plan=json(planPath,observerPlan),source=pin(collector),lateStart={mode:'canonical-after-proof-render',executable:pin(executable),descriptorPath:path.join(root,'start.json')};
 const custodyValue={rootReviewed:true,runId:'local-test-run',externalCreationReceiptCollector:{plan,source,lateStart}};
 const custody=json(custodyPath,custodyValue),guard=pin(guardPath),executor=pin(executorPath),validator=pin(validatorPath);
 const originalValue={original:{fixture:true},jobs:[],effectiveRecords:[],replacements:[],retiredSubmissions:[],importedSelectedProofs:[],acceptedSigningConfigDigests:[],currentSigningConfig:{},currentSecurityPolicy:{},validatorCore:pin(corePath),nativeCore:{fixture:true},finalCandidate:{fixture:true},submissionBudget:0,newEligibleKeys:[],retryBuildIds:[]};
 const priorContinuation=json(originalPath,originalValue),qualifiedCache=json(cachePath,{qualified:true,cachedAdmissionAllowed:false,entries:[]}),sourcePin=json(sourcePath,{clean:true,pushedReachable:true,commit:sourceCommit});
 const files=[{path:'reviewed-runtime-observer-checker',sha256:'sha256:'+guard.sha256},{path:'reviewed-runtime-custody',sha256:'sha256:'+custody.sha256}],configValue={files,digest:'sha256:'+sha(Buffer.from(files.map(x=>x.path+'='+x.sha256).join('\n')))},configPath=path.join(root,'config.json'),config=json(configPath,configValue),output=path.join(root,'continuation.json');
 const instruction=json(path.join(root,'instruction.json'),{rootReviewed:true,priorContinuation,qualifiedCache,custody,source:sourcePin,config,guard,executor,validator,output});
 return {instruction,instructionPath:path.join(root,'instruction.json'),planPath,custodyPath,sourcePath,collector,executable,observerPlan,custodyValue,sourceCommit,output,root};
}
function run(f,mutate){if(mutate)mutate(f);const result=spawnSync(process.execPath,['--max-old-space-size=128',helper,'--mode','seal-continuation','--instruction',f.instructionPath,'--sha256',pin(f.instructionPath).sha256],{encoding:'utf8',timeout:15000,windowsHide:true,maxBuffer:4096});return {result};}
function withFixture(fn){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'veyviz-late-observer-'));try{fn(fixture(dir));}finally{fs.rmSync(dir,{recursive:true,force:true});assert.equal(fs.existsSync(dir),false,'temporary fixture removed');}}
withFixture(f=>{const {result}=run(f);assert.equal(result.status,0,result.stderr);assert(fs.existsSync(f.output),'valid continuation written');});
for(const [name,mutate] of [
 ['plan pin',f=>{const c=JSON.parse(fs.readFileSync(f.custodyPath));c.externalCreationReceiptCollector.plan.sha256='0'.repeat(64);write(f.custodyPath,c);refreshConfig(f,c);} ],
 ['source pin',f=>{const c=JSON.parse(fs.readFileSync(f.custodyPath));c.externalCreationReceiptCollector.source.sha256='0'.repeat(64);write(f.custodyPath,c);refreshConfig(f,c);} ],
 ['executable pin',f=>{const c=JSON.parse(fs.readFileSync(f.custodyPath));c.externalCreationReceiptCollector.lateStart.executable.sha256='0'.repeat(64);write(f.custodyPath,c);refreshConfig(f,c);} ],
 ['existing descriptor',f=>write(f.custodyValue.externalCreationReceiptCollector.lateStart.descriptorPath,'occupied\n')],
 ['existing journal',f=>write(f.observerPlan.output,'occupied\n')],
 ['source commit',f=>{const p=JSON.parse(fs.readFileSync(f.planPath));p.sourceCommit='b'.repeat(40);write(f.planPath,p);refreshPlanCustodyConfig(f,p);}]
])withFixture(f=>{const {result}=run(f,mutate);assert.notEqual(result.status,0,name);assert.equal(fs.existsSync(f.output),false,name+' refused before continuation output');});
function refreshConfig(f,c){const cp=JSON.parse(fs.readFileSync(path.join(f.root,'config.json')));cp.files.find(x=>x.path==='reviewed-runtime-custody').sha256='sha256:'+sha(fs.readFileSync(f.custodyPath));cp.digest='sha256:'+sha(Buffer.from(cp.files.map(x=>x.path+'='+x.sha256).join('\n')));write(path.join(f.root,'config.json'),cp);const ip=JSON.parse(fs.readFileSync(f.instructionPath));ip.custody=pin(f.custodyPath);ip.config=pin(path.join(f.root,'config.json'));write(f.instructionPath,ip);}
function refreshPlanCustodyConfig(f,p){write(f.planPath,p);const c=JSON.parse(fs.readFileSync(f.custodyPath));c.externalCreationReceiptCollector.plan=pin(f.planPath);write(f.custodyPath,c);refreshConfig(f,c);}
console.log(JSON.stringify({check:'v07 lateStart seal-continuation',valid:1,refused:['plan pin','source pin','executable pin','existing descriptor','existing journal','source commit'].length,temporaryFixturesRemoved:true,cloudCalls:0,configCollection:0,signing:0,deployment:0}));
