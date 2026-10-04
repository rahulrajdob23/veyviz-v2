const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const dir='artifacts/workflow-recovery-20261001/execution/reports/',read=f=>JSON.parse(fs.readFileSync(f,'utf8')),sha=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const h=read(dir+'R09-bson-native-handoff.json'),m=read(dir+h.main.path),c=read(dir+h.cold.path),custody=read(dir+'R09-bson-verified-custody.json'),checks=[];
assert.equal(h.completed,true);assert.equal(h.stage,'complete_cold');
assert.equal(m.completed,true);assert.equal(m.stage,'complete');assert.equal(c.completed,true);assert.equal(c.stage,'complete_cold');
assert.equal(m.checks.length,4);assert.equal(c.checks.length,4);assert.ok([...m.checks,...c.checks].every(x=>x.passed===true));
assert.equal(sha(dir+h.main.path),h.main.sha256);assert.equal(sha(dir+h.cold.path),h.cold.sha256);assert.equal(c.mainSHA,h.main.sha256);assert.equal(c.mainReceipt,h.main.path);
assert.equal(m.dbName,c.dbName);assert.equal(m.reportRunId,c.reportRunId);assert.equal(m.preservedFailedRunId,c.preservedFailedRunId);
assert.equal(sha(dir+h.main.helper),h.main.helperSHA);assert.equal(sha(dir+h.cold.helper),h.cold.helperSHA);
assert.equal(h.tests.count,18);assert.equal(h.tests.suites,2);assert.equal(h.tests.exitCode,0);assert.equal(h.build,0);assert.equal(custody.build.exitCode,0);assert.equal(custody.build.closed,true);assert.equal(sha(dir+custody.build.log),custody.build.logSHA);
const jest=fs.readFileSync(dir+custody.tests.log,'utf8');assert.match(jest,/Tests:\s+18 passed, 18 total/);assert.match(jest,/Test Suites:\s+2 passed, 2 total/);
for(const p of custody.sources){assert.equal(sha(p.path),p.sha256,p.path);assert.equal(sha(p.beforePath),p.beforeSHA,p.beforePath);}
for(const p of custody.pairs){assert.equal(sha(p.source),p.sourceSHA,p.source);assert.equal(sha(p.dist),p.distSHA,p.dist);}
assert.equal(m.sourcePins.length,193);assert.deepEqual(c.sourcePins,m.sourcePins);
for(const p of m.sourcePins){if(p.source)assert.equal(sha(p.source),p.sourceSHA,p.source);else{assert.equal(p.sourceSHA,null);assert.equal(p.dist,'services/reports/dist/libs/shared/src/domain/report-run-context.js');}assert.equal(sha(p.dist),p.distSHA,p.dist);}
assert.equal(m.cleanup.allClosed,true);assert.equal(c.cleanup.allClosed,true);assert.equal(m.cleanup.connectionsClosed,true);assert.equal(c.cleanup.connectionsClosed,true);
checks.push('18 focused checks/two suites, canonical build0, four exact source-before copies/two output pairs,192 native source/dist pairs plus one dist-only record verified at closure; main4/one cold4 and resources closed.');
const frozen=m.ownerResponses.actualFrozenRow,t=frozen.snapshot.template;
assert.deepEqual(m.ownerResponses.postEditFrozenRow,frozen);assert.deepEqual(c.ownerResponses.coldNativeRow,frozen);
assert.equal(m.inventory.length,27);assert.equal(Object.keys(t.metricAudit).length,40);assert.deepEqual(c.ownerResponses.coldConsumers,m.inventory.map(({key,segments,value})=>({key,segments,value})));
const pointer=(root,ref)=>ref.slice(1).split('/').reduce((v,k)=>v[k.replace(/~1/g,'/').replace(/~0/g,'~')],root);
for(const entry of m.inventory){const a=t.metricAudit[entry.key];assert.ok(a,entry.key);assert.deepEqual(a.value,entry.value,entry.key);assert.equal(a.evidenceRef,entry.evidenceRef);assert.deepEqual(pointer(frozen.snapshot,a.evidenceRef),a.value);assert.equal(a.authorizedScope.tenantId,m.tenantId);assert.equal(a.authorizedScope.siteId,m.context.site);assert.equal(a.timezone,m.context.timezone);assert.equal(a.reportInterval.from,m.context.from);assert.equal(a.reportInterval.to,m.context.to);for(const k of ['source','version','watermark'])if(a.owner[k]===null)assert.equal(typeof a.unsupported[k],'string');for(const k of ['calculatedAt','dataThrough','completeness','estimationMethod'])if(a[k]===null)assert.equal(typeof a.unsupported[k],'string');}
const fact=m.ownerResponses.actualFactResponse.areas[0];assert.equal(fact.status,'unavailable');assert.equal(fact.value,null);assert.equal(fact.quality.state,'stale');assert.equal(fact.reason,'direct_reading_stale');assert.equal(fact.businessDate,'2026-10-02');assert.equal(fact.timezone,'UTC');assert.equal(fact.source.methodVersion,'analytics.direct-area.summary-count-area');assert.notEqual(fact.observedAt,m.context.generatedAt);
checks.push('Every27 actual HTML/PDFKit scalar resolves its stored40-envelope audit; unknown provenance remains null with reasons; native stale direct fact retains source/time without inventing current value.');
const before=read(dir+h.rawEvidence.mainBefore),after=read(dir+h.rawEvidence.mainAfter),coldBefore=read(dir+h.rawEvidence.coldBefore),coldAfter=read(dir+h.rawEvidence.coldAfter);
assert.deepEqual(coldBefore,after);assert.deepEqual(coldAfter,after);
assert.deepEqual(Object.keys(before).filter(k=>JSON.stringify(before[k])!==JSON.stringify(after[k])).sort(),['reportRuns','sites','sync_counters','topology_sync_events']);
assert.equal(after.reportRuns.length,before.reportRuns.length+1);
for(const row of before.reportRuns)assert.deepEqual(after.reportRuns.find(r=>r.reportRunId===row.reportRunId),row,row.reportRunId);
assert.ok(before.reportRuns.find(r=>r.reportRunId===m.preservedFailedRunId));assert.equal(after.reportRuns.filter(r=>r.reportRunId===m.reportRunId).length,1);
assert.equal(after.topology_sync_events.length,before.topology_sync_events.length+1);assert.equal(h.declaredDelta.newSiteEventSeq,'3');assert.equal(h.declaredDelta.frozenRowUnchanged,true);
assert.equal(sha(dir+h.rawEvidence.coldBefore),c.checks[0].cloneWholeBeforeSHA);assert.equal(sha(dir+h.rawEvidence.coldAfter),c.checks[3].cloneWholeAfterSHA);assert.equal(sha(dir+h.rawEvidence.originalInput),c.checks[0].originalInputSHA);assert.equal(sha(dir+h.rawEvidence.originalSix),c.checks[0].originalSixSHA);
checks.push('One new corrected report in same clone; all previous frozen rows including failed row exact; owner change touches site/counter/one event only; independent whole cold graph and retained original input hashes exact.');
assert.equal(m.checks[3].originalR15R16Reports,18);assert.equal(m.checks[3].originalR09Reports,6);
checks.push('Retained24 original frozen reports preserved; literal R09 metadata/freeze proof qualified to native clone wiring and actual HTML/reduced PDFKit, without Web visual or external delivery claims.');
fs.writeFileSync(path.join(__dirname,'R09-final-independent-verification.json'),JSON.stringify({status:'pass',capturedAt:new Date().toISOString(),checks,main:{path:h.main.path,sha256:h.main.sha256},cold:{path:h.cold.path,sha256:h.cold.sha256},focusedChecks:18,renderedScalars:27,auditedEnvelopes:40,currentNativePairs:193,limits:h.limits,deployment:false,externalSends:0},null,2)+'\n');
console.log('R09 root PASS4: main4/ONEcold4/193pairs/27 rendered scalars/40 envelopes/original24 frozen rows exact.');
