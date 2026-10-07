'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),vm=require('node:vm');
const root=path.resolve(__dirname,'../../../..'),base='artifacts/workflow-recovery-20261001/execution/cross-feature/',sha=b=>crypto.createHash('sha256').update(b).digest('hex'),entry=require('./C08-20261007-parent-entry.cjs');
const ref=file=>({path:file,sha256:sha(fs.readFileSync(path.resolve(root,file)))}),put=(name,value)=>{const file=path.join(__dirname,'C08-20261007-'+name);fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n',{flag:'wx'});return ref(path.relative(root,file).replaceAll('\\','/'));};
const originalRef=process.argv[2]?{path:process.argv[2],sha256:process.argv[3]}:ref(base+'image12-recovery-descriptor-FINAL-DRAFT06.json'),original=entry.checked(originalRef),d=structuredClone(original),originalPlan=ref(base+'C08-20261007-SLO-DRAFT.json');
assert.equal(original.sourcePins[base+'C06-C07-C05-C08-image06-lpr-process.cjs'],'e55c5e803c245ae0ab3905cf14ce487b5c33aa8a25992a993a75b6a1696b0613');
const invocationEntry=base+'C08-20261007-parent-entry.cjs',invocationScript=base+'C08-20261007-parent-invoke.ps1',newPrefix=path.join(__dirname,'C08-20261007-parent01');
for(const suffix of ['.state.json','.request.json','.ack.json','.monitor.json','.runner.stdout.log','.runner.stderr.log'])assert(!fs.existsSync(newPrefix+suffix),'unused separate C08 parent prefix');
const names={wrapper:path.basename(invocationEntry),main:path.basename(invocationEntry),launcher:path.basename(invocationScript),monitor:path.basename(invocationScript)},components={};
for(const part of ['wrapper','main','launcher','monitor']){
 const component=ref(original.runtimeDescriptor[part]),text=fs.readFileSync(path.resolve(root,component.path),'utf8'),replacements=[];
 if(part!=='main'){
  for(const key of ['wrapper','main','launcher','monitor']){const from=path.basename(original.runtimeDescriptor[key]),to=names[key],count=text.split(from).length-1;if(count&&from!==to)replacements.push([from,to,count]);}
  const oldPrefix=path.basename(original.runtimeDescriptor.prefix),prefixCount=text.split(oldPrefix).length-1;if(prefixCount)replacements.push([oldPrefix,path.basename(newPrefix),prefixCount]);
  if(part==='launcher'){const from=/'([^']*descriptor-DRAFT[^']*\.json)'/.exec(text)?.[1];assert(from);replacements.push([from,'C08-20261007-parent-descriptor-DRAFT.json',1]);}
  if(part==='launcher'||part==='monitor')for(const[from,to]of [['$PSCommandPath','$taskC08InvocationPath'],['$PSScriptRoot','$taskC08Directory']]){const count=text.split(from).length-1;if(count)replacements.push([from,to,count]);}
 }
 components[part]={...component,replacements};
}
const plan=entry.checked(originalPlan),admit=process.argv[4]==='--admit';assert.equal(plan.rootReviewed,false);assert.equal(plan.runtimeLaunchReady,false);if(admit){assert.equal(process.env.ROOT_C08_PARENT_ADMISSION,'approved');plan.rootReviewed=true;}
const planRef=admit?put('parent-SLO-ROOT-ADMITTED.json',plan):originalPlan;
Object.assign(d,{rootReviewed:admit,runtimeLaunchReady:admit,used:false,familyAccepted:false,runtimeMode:'business',launcher:invocationScript,c08ParentInvocation:{kind:'C08-existing-parent-invocation',rootReviewed:admit,inheritedDescriptor:originalRef,components,plan:planRef,originalPlan,routeCauseQualification:admit?{path:process.argv[5],sha256:process.argv[6]}:null,latestIndependentCleanup:admit?{path:process.argv[7],sha256:process.argv[8]}:ref(base+'image12-recovery-run06-rootclosure-independent.actual.json'),noOwnerOrBodyProbe:true}});
Object.assign(d.runtimeDescriptor,{prefix:newPrefix,wrapper:invocationEntry,main:invocationEntry,launcher:invocationScript,monitor:invocationScript});d.optionalC08={defaultEnabled:true,separateRootReviewedDescriptor:true,scopedActualParentBeforeEffects:true};
for(const file of [invocationEntry,invocationScript,base+'C08-20261007-parent-prepare.cjs',base+'C08-20261007-live-parent.cjs',originalPlan.path,planRef.path,base+'C08-20261007-source-binding.json'])d.sourcePins[file]=ref(file).sha256;
d.sourcePins[originalRef.path]=originalRef.sha256;
entry.validate(d,admit);new vm.Script(entry.source(d,'wrapper'),{filename:invocationEntry});
let refusal=false;if(!admit)try{entry.validate(d,true);}catch(error){refusal=/AssertionError/.test(error.name);}if(!admit)assert(refusal,'unreviewed pending route cannot launch');
const descriptor=put(admit?'parent-descriptor-ROOT-ADMITTED.json':'parent-descriptor-DRAFT.json',d);
const result=put(admit?'parent-ROOT-READY.json':'parent-READY.json',{kind:'C08-existing-parent-invocation-source-ready',prepared:true,rootReviewPending:!admit,runtimeLaunchReady:admit,runtimeLaunched:false,familyAccepted:false,descriptor,inheritedDescriptor:originalRef,inheritedPins:Object.keys(original.sourcePins).length,parentEntry:ref(invocationEntry),launcherAndMonitor:ref(invocationScript),liveParentBinder:ref(base+'C08-20261007-live-parent.cjs'),limits:plan.limits,scope:plan.scope,selectedMainColdUnchanged:true,noFullWrapperBodyCopies:true,sourceCheck:{exactPinnedReplacementCounts:true,wrapperSyntaxPassed:true,unreviewedRouteRefused:!admit},remaining:admit?['Actual ROOT PTY/local lease','Whole main + independent cold + eight C08 native operations + C08 independent cold + typed inverses + independent ROOT cleanup']:['Exact ROOT route-cause qualification selecting the current parent','Latest independent owner/data cleanup','ROOT admission of separately frozen invocation and live-parent plan'],ownerExecutions:0,authFlows:0,workflowRuns:0});console.log(JSON.stringify({prepared:true,descriptor,ready:result,inheritedPins:Object.keys(original.sourcePins).length,runtimeLaunchReady:admit,owners:0,workflowRuns:0}));
