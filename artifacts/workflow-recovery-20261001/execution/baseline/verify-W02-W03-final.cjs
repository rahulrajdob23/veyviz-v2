const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), assert = require('node:assert/strict');
const dir = 'artifacts/workflow-recovery-20261001/execution/lpr-watchlist/';
const read = f => JSON.parse(fs.readFileSync(path.resolve(f), 'utf8'));
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(path.resolve(f))).digest('hex');
const h = read(dir + 'W02-W03-HANDOFF.json');
const [core, priorCold, m, c] = h.receipts.map(r => { assert.equal(sha(r.file), r.sha); return read(r.file); });
const checks = [];
for (const [i, r] of [core, priorCold, m, c].entries()) {
  assert.equal(r.status, 'passed'); assert.equal(r.checks.length, [6, 3, 3, 3][i]);
  assert.ok(r.checks.every(x => x.passed === true)); assert.equal(r.resourcesClosed, true);
}
for (const [file, hash] of [[m.coreReceipt,m.coreReceiptSha],[m.coreCold,m.coreColdSha],[m.bootstrapCause,m.bootstrapCauseSha],[c.mainReceipt,c.mainReceiptSha],[c.coreReceipt,c.coreReceiptSha],[c.priorCoreCold,c.priorCoreColdSha],[core.positiveReceipt,core.positiveSha],[priorCold.mainReceipt,priorCold.mainReceiptSha]]) assert.equal(sha(file), hash, file);
assert.equal(c.readOnly, true); assert.equal(priorCold.readOnly, true);
const positive = read(core.positiveReceipt);
assert.equal(positive.status, 'first_failure'); assert.equal(positive.checks[0].passed, true);
assert.deepEqual(positive.checks[0].observed.projection, core.positiveProvenance);
assert.equal(core.positiveProvenance.matchScore, .95); assert.equal(core.positiveProvenance.thresholdApplied, .8);
assert.equal(core.positiveProvenance.decision, 'matched'); assert.equal(core.positiveProvenance.watchlistPersonId, h.fixture.personId);
assert.equal(core.oldRowsBeforeSha, core.oldRowsAfterSha);
checks.push('Retained positive native Mongoose-prefix provenance and main6/cold3 plus missing native notify3/read-only continuation3 pass; failed suffixes stay qualified.');
for (const check of core.checks.slice(0, 4)) { assert.equal(check.observed.reply.suppressed, true); assert.deepEqual(check.observed.before, check.observed.after); assert.equal(check.observed.notificationInvocations, 0); }
const duplicate = core.checks[4].observed, delayed = core.checks[5].observed;
assert.equal(duplicate.sourceEventOccurrences, 1); assert.deepEqual(duplicate.before, duplicate.after); assert.equal(duplicate.deliveryJobs, 0);
assert.equal(delayed.historical.threshold, .8); assert.equal(delayed.current.threshold, .9); assert.notEqual(delayed.current.revision, delayed.historical.revision);
assert.equal(delayed.reply.suppressed, true); assert.deepEqual(delayed.before, delayed.after);
for (const check of m.checks.slice(0, 2)) { const o = check.observed; assert.equal(o.reply.suppressed, true); assert.equal(o.currentOwnerThreshold, .9); assert.equal(o.historicalSuppliedThreshold, .1); assert.equal(o.notificationInvocations, 0); assert.equal(o.fanouts, 0); assert.deepEqual(o.before, o.after); }
const coldEffect = c.checks[0].observed;
assert.deepEqual(coldEffect.boundaryIds, m.checks.slice(0, 2).map(x => x.observed.id));
for (const k of ['absentAlerts','absentWorkflows','absentWatchlistRows']) assert.equal(coldEffect[k], 2);
assert.equal(coldEffect.deliveryJobs, 0); assert.equal(coldEffect.deliveryReceipts, 0);
assert.equal(coldEffect.positiveWorkflowSha, core.positiveWorkflowSha); assert.equal(priorCold.checks[0].observed.projectionSha, core.positiveWorkflowSha);
assert.equal(coldEffect.historicalRevision, core.positiveProvenance.profileRevision);
assert.equal(c.checks[1].observed.currentRevision, delayed.current.revision); assert.equal(c.checks[1].observed.currentThreshold, .9); assert.equal(c.checks[1].observed.certificateReissued, false);
checks.push('Qualifying score keeps exact person/camera/time/evidence/type provenance; four negatives and both native notification entry types have no effects; duplicate and delayed-old-profile contracts persist cold.');
assert.deepEqual(core.ownedWholeAfter, priorCold.ownedWholeBefore); assert.deepEqual(priorCold.ownedWholeBefore, priorCold.ownedWholeAfter);
for (const r of [m,c]) { assert.deepEqual(r.ownedWholeBefore,r.ownedWholeAfter); assert.deepEqual(r.originalWholeBefore,r.originalWholeAfter); assert.deepEqual(r.originalWholeAfter,core.originalWholeAfter); }
assert.deepEqual(m.ownedWholeAfter,c.ownedWholeBefore); assert.equal(Object.keys(m.ownedWholeBefore).length,20); assert.equal(Object.keys(m.originalWholeBefore).length,6);
const cause = read(m.bootstrapCause);
assert.equal(cause.status,'first_failure_cause_recovered_read_only'); assert.deepEqual(cause.changedCollections,['alert_types']);
assert.deepEqual(cause.ownedWholeBefore,core.ownedWholeAfter); assert.deepEqual(cause.ownedWholeAfter,m.ownedWholeBefore); assert.deepEqual(cause.originalWholeAfter,core.originalWholeAfter);
for(const k of Object.keys(core.ownedWholeAfter)) if(k !== 'alert_types') assert.deepEqual(core.ownedWholeAfter[k],m.ownedWholeBefore[k],k);
assert.equal(cause.taxonomyChangedFields.length,20); assert.equal(new Set(cause.taxonomyChangedFields.map(x=>x.id)).size,20);
for(const row of cause.taxonomyChangedFields) { assert.deepEqual(row.fields,['updatedAt']); for(const k of ['oldUpdatedAt','newUpdatedAt','oplogWall']) assert.ok(Number.isFinite(Date.parse(row[k]))); assert.ok(Date.parse(row.newUpdatedAt)>Date.parse(row.oldUpdatedAt)); }
checks.push('Twenty owned and six original collections remain exact; only the recovered bootstrap metadata transition is qualified by twenty native updatedAt-only oplog rows.');
assert.equal(m.sourcePins.length,207); assert.equal(c.loadedSourcePins.length,88); assert.equal(priorCold.loadedSourcePins.length,89);
const pins = new Map(m.sourcePins.map(p=>[p.source,p])), oldPins = new Map(core.sourcePins.map(p=>[p.source,p]));
assert.equal(pins.size,207); assert.equal(oldPins.size,207); assert.equal(m.sourceEvolution.length,1);
const e = read(dir+'W02-W03-source-eol-qualification.json'), evolution = m.sourceEvolution[0];
assert.equal(sha(dir+'W02-W03-source-eol-qualification.json'),h.custody.eolQualification.sha); assert.equal(e.status,'passed'); assert.equal(e.runtimeRerun,false);
assert.equal(e.source,evolution.source); assert.equal(e.oldSourceSha,evolution.sourceSha); assert.equal(e.distSha,evolution.distSha);
for(const p of m.sourcePins) { const old=oldPins.get(p.source); assert.ok(old); if(p.source===e.source) { assert.equal(old.sourceSha,evolution.oldSourceSha); assert.equal(old.distSha,evolution.oldDistSha); assert.equal(p.sourceSha,evolution.sourceSha); assert.equal(p.distSha,evolution.distSha); assert.equal(sha(e.archive),p.sourceSha); } else { assert.deepEqual(p,old); assert.equal(sha(p.source),p.sourceSha,p.source); } assert.equal(sha(p.dist),p.distSha,p.dist); }
for(const p of c.loadedSourcePins) assert.deepEqual(p,pins.get(p.source));
for(const p of priorCold.loadedSourcePins) assert.deepEqual(p,oldPins.get(p.source));
assert.equal(sha(e.source),e.sourceSha); assert.equal(sha(e.dist),e.distSha);
const archive=fs.readFileSync(path.resolve(e.archive),'utf8'), current=fs.readFileSync(path.resolve(e.source),'utf8');
assert.equal(Buffer.byteLength(archive)-Buffer.byteLength(current),5); assert.equal(e.removedBytes,5); assert.equal(archive.replaceAll('\r',''),current.replaceAll('\r',''));
const a=archive.split('\n'), b=current.split('\n'); assert.equal(a.length,b.length);
const changed=[]; for(let i=0;i<a.length;i++) if(a[i]!==b[i]) { assert.equal(a[i],b[i]+'\r'); changed.push(i+1); }
assert.deepEqual(changed,[845,1960,2010,2011,2012]); assert.deepEqual(e.changedLines,changed);
for(const p of m.helperPins) assert.equal(sha(p.file),p.sha,p.file);
checks.push('All207 actual source/dist pairs verified, one shared gate evolution,88 current and89 prior cold loaded pairs; exact five CR removals preserve tested code/dist with no runtime replay.');
fs.writeFileSync(path.join(__dirname,'W02-W03-final-independent-verification.json'),JSON.stringify({status:'pass',capturedAt:new Date().toISOString(),checks,receipts:h.receipts,positivePrefix:{file:core.positiveReceipt,sha:core.positiveSha,globalStatus:positive.status,acceptedPrefixOnly:1},sourceEvolution:m.sourceEvolution,eolQualification:e,taxonomyQualification:h.taxonomyQualification,limits:h.limits,deployment:false,externalSends:0},null,2)+'\n');
console.log('W02/W03 root PASS4: native main6/cold3/notify3/current cold3;207pairs; exact history and controlled muted delivery.');
