const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=process.cwd(),base=path.join(root,'artifacts/workflow-recovery-20261001/execution'),reports=path.join(base,'reports');
const read=p=>JSON.parse(fs.readFileSync(p,'utf8')),sha=v=>crypto.createHash('sha256').update(v).digest('hex'),norm=v=>v.normalize('NFKC').replace(/\s+/g,' ').trim();
const packetFile=path.join(reports,'R08-native-web-PDF-parity-launch-packet-20261005.json'),packet=read(packetFile),packetSHA=sha(fs.readFileSync(packetFile));
for(const [file,expected] of Object.entries(packet.pins))assert.equal(sha(fs.readFileSync(path.resolve(root,file))),expected,file);
const states=['missing_owner','valid_zero','stale_owner','partial_retained_history','historical_lpr_unavailable'];
const records=[];
for(const mode of ['main','cold']){
 const stem=path.join(reports,'R08-native-web-PDF-parity-20261005-Web-admission-'+mode),receipt=read(stem+'.json'),monitor=read(stem+'.monitor.json');
 assert.equal(receipt.mode,mode);assert.equal(receipt.packetSHA256,packetSHA);assert.equal(receipt.completed,true);assert.equal(receipt.nativeExit,0);assert.equal(receipt.resourcesClosed,true);
 assert.equal(monitor.passed,true);assert.equal(monitor.closed,true);assert.equal(monitor.nativeExit,0);assert.equal(monitor.abortReason,null);
 assert.equal(receipt.humanCodeFlows,0);assert.equal(receipt.newIamGrants,0);assert.equal(receipt.newSecurityIdentities,0);assert.deepEqual(receipt.originalGraphBefore,receipt.originalGraphAfter);
 assert.deepEqual(receipt.outputs.map(x=>x.state),states);
 for(const out of receipt.outputs){
  const ui=read(out.uiReceipt),text=fs.readFileSync(out.pdf.replace(/\.pdf$/,'-pdf-text.txt'),'utf8'),pdf=fs.readFileSync(out.pdf);
  assert.equal(ui.completed,true);assert.equal(out.warningParity,true);assert.equal(sha(pdf),out.pdfSHA256);assert.equal(pdf.subarray(0,5).toString(),'%PDF-');assert.equal(sha(text),out.pdfTextSHA256);assert.equal(sha(ui.iframeText),out.iframeTextSHA256);
  assert.equal(ui.nativeData.meta.reportId,out.reportRunId);assert.equal(out.persistedNativeSnapshot,out.state!=='historical_lpr_unavailable');
  for(const warning of out.warnings){assert(norm(ui.iframeText).includes(norm(warning)));assert(norm(text).includes(norm(warning)));}
  assert.deepEqual(out.unknownMetricHttpRejections.map(x=>[x.metric,x.status]),[['unrecognized_metric',400],['daily_detection_count',400]]);
  if(out.state==='valid_zero'){assert.equal(ui.nativeData.incidentFacts.total,0);assert.equal(ui.nativeData.incidentFacts.completeness,'complete');}
  if(out.state==='stale_owner')assert.equal(ui.nativeData.operatorFacts.areas[0].currentPeople.value,null);
  if(out.state==='partial_retained_history')assert.equal(ui.nativeData.siteFacts.sources.watchlist.status,'partial');
  if(out.state==='historical_lpr_unavailable'){const metric=ui.nativeData.siteFacts.sources.lprPolicyHits;assert.equal(metric.status,'unavailable');assert.equal(metric.basis,'historical_policy_evaluations_not_retained');assert.equal(metric.metrics,undefined);}
 }
 records.push({mode,receipt,files:[stem+'.json',stem+'.monitor.json'].map(file=>({path:path.relative(root,file).replaceAll('\\','/'),sha256:sha(fs.readFileSync(file))}))});
}
for(let i=0;i<states.length;i++){const a=records[0].receipt.outputs[i],b=records[1].receipt.outputs[i];if(a.persistedNativeSnapshot)assert.equal(a.nativeRenderInputSHA256,b.nativeRenderInputSHA256,states[i]);assert.deepEqual(a.warnings,b.warnings);}
// Independent native LPR reads have fresh capture times; every other field must remain exact.
const lpr=records.map(x=>structuredClone(x.receipt.nativeLprResponse)),data=records.map(x=>structuredClone(read(x.receipt.outputs[4].uiReceipt).nativeData));
for(const key of ['policies','visits','decisions','actors','policyHits']){const first=Date.parse(lpr[0][key].capturedAt),second=Date.parse(lpr[1][key].capturedAt);assert(Number.isFinite(first)&&Number.isFinite(second)&&second>=first);for(const row of lpr)delete row[key].capturedAt;}
for(const key of ['lpr','lprPolicies','lprDecisions','lprActors','lprPolicyHits'])for(const row of data){assert(Number.isFinite(Date.parse(row.siteFacts.sources[key].capturedAt)));delete row.siteFacts.sources[key].capturedAt;}
assert.deepEqual(lpr[0],lpr[1]);assert.deepEqual(data[0],data[1]);
const proof={status:'pass',at:new Date().toISOString(),family:'R08',packetSHA256:packetSHA,currentPins:Object.keys(packet.pins).length,states,mainAndIndependentCold:true,outputs:10,unknownMetricRejections:20,originalGraphsUnchanged:true,receipts:records.flatMap(x=>x.files),qualification:'Local compiled native owner/Gateway/Web/Chromium PDF with existing declared local admin identity/IAM/legal audit seams; no human OIDC/IAM, native device or staging claim. Four persisted native frozen snapshots plus one in-memory render input enriched from an actual native LPR response; no new immutable snapshot/generation claim for the enriched case. Prior failures remain preserved. No database writes, grants, real messages or deployment.'};
fs.writeFileSync(path.join(base,'baseline/R08-final-independent-verification.json'),JSON.stringify(proof,null,2)+'\n');console.log(JSON.stringify(proof));
