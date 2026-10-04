'use strict';
// One retained-input render only; no owners, browser, PDF, fixture or product writes.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'../../../..'),sha=x=>createHash('sha256').update(x).digest('hex');
const destination=path.join(__dirname,'R08-native-html-stale-admitted.json');
assert(!fs.existsSync(destination),'One invocation only; preserve previous receipt');
const receipt={phase:'resource_admission',completed:false,nativeExit:null,checks:[],limits:['Retained native facts rendered by current compiled enterprise HTML; no browser, PDF, owners or acceptance closure.','Unsupported metric remains unreachable through the native forecast request.']};
const timer=setTimeout(()=>{receipt.error='20 second bounded render deadline';receipt.nativeExit=124;fs.writeFileSync(destination,JSON.stringify(receipt,null,2)+'\n');process.exit(124);},20000);
const paths=['R09-native-bson-cold-dbb992c0-f799-4050-b552-ceaa7b6b9f7e.json','R09-original-six-before.ejson'];
try{
  const freeKiB=Number(execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command','(Get-CimInstance Win32_OperatingSystem -OperationTimeoutSec 5).FreePhysicalMemory'],{timeout:8000,windowsHide:true,encoding:'utf8'}).trim());
  assert(Number.isFinite(freeKiB)&&freeKiB>0,'Host memory observable unavailable');
  receipt.admission={hostFreeMiB:freeKiB/1024,requiredHostFreeMiB:512,nodeHeapMiB:128};
  assert(receipt.admission.hostFreeMiB>=512,'Host admission below512MiB; no native imports');
  receipt.phase='retained_input_and_renderer_custody';
  const before=paths.map(name=>({name,sha256:sha(fs.readFileSync(path.join(__dirname,name)))}));
  const cold=JSON.parse(fs.readFileSync(path.join(__dirname,paths[0]),'utf8'));
  assert.equal(cold.completed,true);const stale=cold.ownerResponses.coldNativeRow;
  const staleFact=stale.snapshot.template.operatorFacts.areas[0].currentPeople;
  assert.equal(staleFact.reason,'direct_reading_stale');assert.equal(staleFact.value,null);assert.equal(staleFact.provenance.quality.state,'stale');
  const {EJSON}=require('bson');
  const rows=EJSON.parse(fs.readFileSync(path.join(__dirname,paths[1]),'utf8'),{relaxed:true});
  const missing=rows.find(r=>r.snapshot?.template?.operatorFacts?.status==='unavailable'&&r.snapshot.template.operatorFacts.reason==='analytics_owner_facts_unavailable');
  assert(missing,'Genuine retained missing Analytics owner row unavailable');
  const pinByDist=new Map(cold.sourcePins.map(p=>[path.resolve(root,p.dist),p]));
  const checkPin=file=>{const p=pinByDist.get(file);assert(p,'Missing existing source/dist custody: '+path.relative(root,file));assert.equal(sha(fs.readFileSync(file)),p.distSHA);assert(p.source&&p.sourceSHA,'Missing source attribution');assert.equal(sha(fs.readFileSync(path.join(root,p.source))),p.sourceSHA);return p;};
  const entry=path.join(root,'services/reports/dist/services/reports/src/services/report-html.renderer.js');
  checkPin(entry);const {renderEnterpriseReportHtml}=require(entry);
  receipt.loadedRendererPins=Object.keys(require.cache).filter(f=>f.startsWith(path.join(root,'services/reports/dist'))).map(checkPin);
  receipt.phase='native_common_html_render';receipt.outputs=[];
  const escape=x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
  for(const [state,row]of [['stale_owner',stale],['missing_owner',missing]]){
    const inputHash=sha(JSON.stringify(row.snapshot));
    const data=row.snapshot.template,html=renderEnterpriseReportHtml({data,localeInput:{locale:'en',timezone:'UTC'}});
    assert.equal(sha(JSON.stringify(row.snapshot)),inputHash,'Renderer mutated retained snapshot');
    const filename='R08-native-html-'+state+'.html';assert(!fs.existsSync(path.join(__dirname,filename)));fs.writeFileSync(path.join(__dirname,filename),html);
    const area=data.operatorFacts.areas?.[0],index=area?html.indexOf(escape(area.label)):-1;
    const slot=index<0?null:html.slice(index,index+700);
    const plain=html.replace(/<style[\s\S]*?<\/style>/gi,'').replace(/<[^>]+>/g,' ');
    receipt.outputs.push({state,reportRunId:row.reportRunId,snapshotSha256:inputHash,htmlFile:filename,htmlSha256:sha(html),outputHeader:html.slice(0,400),ownerStatus:data.operatorFacts.status,ownerReason:data.operatorFacts.reason??null,inputFact:area?.currentPeople??null,slotHTML:slot,slotLabel:slot?.match(/class="mm-label">([^<]+)</)?.[1]??null,slotValue:slot?.match(/class="mm-value">([^<]+)</)?.[1]??null,staleQualifierVisible:/\bstale\b|direct_reading_stale/i.test(plain),evidenceWarnings:data.evidence?.warnings??[],warningObservations:(data.evidence?.warnings??[]).map(w=>({warning:w,visible:html.includes(escape(w))})),missingOwnerCallouts:[...html.matchAll(/<div class="callout">([\s\S]*?)<\/div>/g)].map(m=>m[1]).filter(v=>/unavailable/i.test(v)).slice(0,8)});
  }
  for(const p of before)assert.equal(sha(fs.readFileSync(path.join(__dirname,p.name))),p.sha256,'Original retained input changed');
  receipt.originalInputs=before;receipt.checks=['Existing renderer loaded source/dist pairs hash exact','Genuine stale null and missing owner retained rows rendered without snapshot mutation','Original source receipts byte exact'];
  const actual=receipt.outputs[0];
  receipt.finding={staleQualifierLost:actual.slotValue==='Unavailable'&&!actual.staleQualifierVisible,slotValue:actual.slotValue,quality:actual.inputFact.provenance.quality,enterprisePdfParity:'Same native HTML renderer is used by Chromium PDF; no PDF execution claimed'};
  receipt.phase='complete';receipt.completed=true;receipt.nativeExit=0;
}catch(error){receipt.error=error.stack??String(error);receipt.nativeExit=1;process.exitCode=1;}
finally{clearTimeout(timer);fs.writeFileSync(destination,JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify({completed:receipt.completed,nativeExit:receipt.nativeExit,phase:receipt.phase,finding:receipt.finding??null,receipt:path.relative(root,destination)}));}
