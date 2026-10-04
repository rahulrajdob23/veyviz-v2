'use strict';
// Retained native facts only; one current-build render and one fresh-process cold comparison.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const root=path.resolve(__dirname,'../../../..'),mode=process.argv[3],sha=x=>createHash('sha256').update(x).digest('hex');
assert(['main','cold'].includes(mode));const buildFile=path.resolve(root,process.argv[2]);
const destination=path.join(__dirname,`R08-current-native-${mode}.json`);assert(!fs.existsSync(destination),'Preserve previous attempt');
const receipt={mode,phase:'resource_admission',completed:false,nativeExit:null,checks:[],limits:['Compiled enterprise HTML only; no browser/PDF/owner/fixture/identity mutation.','Native complete grouped-incident zero is retained; direct-area available zero is a separate unit-regression check.','Full R08 remains open: unsupported metric is unreachable through current native report requests.']};
try{
  receipt.admission={hostFreeMiB:Math.floor(os.freemem()/1048576),requiredHostFreeMiB:512,heapMiB:128};assert(receipt.admission.hostFreeMiB>=512,'Resource refusal');
  receipt.phase='current_canonical_build_authority';const build=JSON.parse(fs.readFileSync(buildFile,'utf8'));
  assert(build.service==='reports'&&build.completed&&build.nativeExit===0&&build.sourceStable&&build.collectorClosed&&!build.parentLoadedTypeScript);
  assert.equal(build.command,'pnpm --filter @veyviz/reports run build');assert.equal(build.prePostHooks,'existing_pnpm_configuration');assert.equal(build.missingPlannedOutputs.length,0);
  assert.equal(sha(fs.readFileSync(path.join(root,build.log))),build.logSHA);
  receipt.buildAuthority={path:path.relative(root,buildFile),sha256:sha(fs.readFileSync(buildFile)),command:build.command,nativeExit:build.nativeExit,sourceStable:build.sourceStable,collectorClosed:build.collectorClosed,pairCount:build.pairs.length,log:build.log,logSHA:build.logSHA};
  const pinByDist=new Map(build.pairs.map(p=>[path.resolve(root,p.dist),p]));
  const checkPin=file=>{const p=pinByDist.get(file);assert(p,'No fresh canonical output lineage: '+path.relative(root,file));assert.equal(sha(fs.readFileSync(file)),p.distSHA);assert.equal(sha(fs.readFileSync(path.join(root,p.source))),p.sourceSHA);return p;};
  const entry=path.join(root,'services/reports/dist/services/reports/src/services/report-html.renderer.js');checkPin(entry);
  receipt.phase='retained_input_admission';const names=['R09-native-bson-cold-dbb992c0-f799-4050-b552-ceaa7b6b9f7e.json','R09-original-six-before.ejson'];
  const baseline=JSON.parse(fs.readFileSync(path.join(__dirname,'R08-availability-prerequisites.json'),'utf8'));
  receipt.originalInputs=names.map(name=>({name,sha256:sha(fs.readFileSync(path.join(__dirname,name)))}));
  for(const p of receipt.originalInputs)assert.equal(p.sha256,baseline.inputs.find(x=>x.path===p.name).sha256);
  const cold=JSON.parse(fs.readFileSync(path.join(__dirname,names[0]),'utf8'));assert(cold.completed);
  const stale=cold.ownerResponses.coldNativeRow;assert.equal(stale.snapshot.template.operatorFacts.areas[0].currentPeople.provenance.quality.state,'stale');
  const {EJSON}=require('bson');const missing=EJSON.parse(fs.readFileSync(path.join(__dirname,names[1]),'utf8'),{relaxed:true}).find(r=>r.snapshot?.template?.operatorFacts?.reason==='analytics_owner_facts_unavailable');assert(missing);
  const main=mode==='cold'?JSON.parse(fs.readFileSync(path.join(__dirname,'R08-current-native-main.json'),'utf8')):null;
  if(main){assert(main.completed&&main.nativeExit===0);assert.deepEqual(main.buildAuthority,receipt.buildAuthority);assert.deepEqual(main.originalInputs,receipt.originalInputs);}
  receipt.phase='native_common_renderer';const {renderEnterpriseReportHtml}=require(entry);
  const {createReportI18n}=require(path.join(root,'services/reports/dist/services/reports/src/i18n/report-i18n.js'));
  receipt.rendererPairs=Object.keys(require.cache).filter(f=>f.startsWith(path.join(root,'services/reports/dist'))).map(checkPin);receipt.outputs=[];
  const escape=x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
  for(const [state,row]of [['stale_owner',stale],['missing_owner',missing]])for(const locale of ['en','ar']){
    const snapshotSHA=sha(JSON.stringify(row.snapshot)),data=row.snapshot.template,localeInput={locale,timezone:'UTC'};
    assert.equal(data.incidentFacts.total,0);assert.equal(data.incidentFacts.completeness,'complete');assert.equal(data.incidentFacts.journalCursor.baselineComplete,true);assert.equal(data.alerts.total,0);
    const html=renderEnterpriseReportHtml({data,localeInput});assert.equal(sha(JSON.stringify(row.snapshot)),snapshotSHA);
    const i18n=createReportI18n(localeInput),area=data.operatorFacts.areas?.[0],areaIndex=area?html.indexOf(escape(area.label)):-1,slot=areaIndex>=0?html.slice(areaIndex,areaIndex+700):null;
    const slotValue=slot?.match(/class="mm-value">([^<]+)</)?.[1]??null,expectedStale=locale==='ar'?'قديم':'Stale';
    if(state==='stale_owner')assert.equal(slotValue,expectedStale);else assert.equal(data.operatorFacts.status,'unavailable');
    const zeroIndex=html.indexOf(escape(i18n.strings.labels.totalAlerts));assert(zeroIndex>=0);const zeroSlot=html.slice(zeroIndex,zeroIndex+300),zeroValue=i18n.formatCount(0,'-');assert(zeroSlot.includes(`class="value">${zeroValue}<`));
    const warnings=data.evidence?.warnings??[];assert(warnings.every(w=>html.includes(escape(w))));
    const htmlFile=`R08-current-native-${state}-${locale}.html`,htmlSHA=sha(html);
    if(main){const prior=main.outputs.find(x=>x.state===state&&x.locale===locale);assert(prior);assert.equal(htmlSHA,prior.htmlSHA);assert.equal(snapshotSHA,prior.snapshotSHA);assert.equal(sha(fs.readFileSync(path.join(__dirname,htmlFile))),prior.htmlSHA);}
    else{assert(!fs.existsSync(path.join(__dirname,htmlFile)));fs.writeFileSync(path.join(__dirname,htmlFile),html);}
    receipt.outputs.push({state,locale,reportRunId:row.reportRunId,snapshotSHA,htmlFile,htmlSHA,outputHeader:html.slice(0,400),slotLabel:slot?.match(/class="mm-label">([^<]+)</)?.[1]??null,slotValue,inputQuality:area?.currentPeople?.provenance?.quality??null,zero:{metric:'grouped_incidents',value:data.incidentFacts.total,completeness:data.incidentFacts.completeness,displayLabel:i18n.strings.labels.totalAlerts,displayValue:zeroValue,slotHTML:zeroSlot},warnings,warningParityWithFrozen:true,missingOwnerCallouts:[...html.matchAll(/<div class="callout">([\s\S]*?)<\/div>/g)].map(m=>m[1]).slice(0,8),independentColdCompared:Boolean(main)});
  }
  for(const p of receipt.originalInputs)assert.equal(sha(fs.readFileSync(path.join(__dirname,p.name))),p.sha256);
  receipt.rendererPairs.forEach(p=>checkPin(path.resolve(root,p.dist)));
  receipt.checks=['Fresh successful canonical Reports source/output lineage and all loaded renderer pairs current','Actual native stale English/Arabic slots; complete incident zero remains numeric','Genuine missing owner plus original scoped warnings retained','Both source input files and snapshots unchanged',...(main?['Independent cold HTML outputs match main and saved files exactly']:[])];
  receipt.phase='complete';receipt.completed=true;receipt.nativeExit=0;
}catch(error){receipt.error=error.stack??String(error);receipt.nativeExit=1;process.exitCode=1;}
finally{fs.writeFileSync(destination,JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify({mode,completed:receipt.completed,nativeExit:receipt.nativeExit,phase:receipt.phase,pairs:receipt.rendererPairs?.length??0,outputs:receipt.outputs?.length??0,receipt:path.relative(root,destination)}));}
