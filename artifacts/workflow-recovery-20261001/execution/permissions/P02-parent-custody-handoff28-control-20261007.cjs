'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const dir=__dirname,sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const read=name=>JSON.parse(fs.readFileSync(path.join(dir,name),'utf8').replace(/^\uFEFF/,''));
const lease=read('P02-native-launch-ready18-20261006.json');
const continuity=require('./P02-native-actual10-continuity15-20261006.cjs');
const custody=continuity.checked(continuity.custodyRef),oldState=continuity.checked(custody.state),oldLease=continuity.checked(oldState.lease);
function project(name){
  const text=fs.readFileSync(path.join(dir,name),'utf8');
  const declaration=text.split('\n').find(line=>line.startsWith(' const attached='));
  assert(declaration);
  // Evaluate the actual production projection only; no graph, transport, auth or business stubs execute.
  return Function('lease','state','scoped','receipt',declaration+'\nreturn attached;')(lease,{connection:{name:lease.scope?.database||'workflow_w06_26ad8a1446c443b1aafeb17999870e63'}},{},{auth:{}});
}
const before=project('P02-native-composition-before-parent-custody28-20261007.cjs');
assert.throws(()=>continuity.productCompatibility(before,oldLease),/explicit root-reviewed privacy overlay required/);
const after=project('P02-native-composition-remaining15-20261006.cjs');
assert.equal(after.parentEntryCustody,lease.parentEntryCustody);
const actual=continuity.productCompatibility(after,oldLease);
assert(actual.explicitPrivacyOverlay && actual.allOtherProductPinsUnchanged && actual.historicalPredecessorNotRelabeled);
const specs=require('./P02-native-attached-checks-20261006.cjs').cases(after.fixture).writes.filter(x=>!x.id.startsWith('job-'));
const anchors=continuity.anchors({lease:after,specs});assert.equal(anchors.length,2);
assert.throws(()=>continuity.productCompatibility({...after,parentEntryCustody:{}},oldLease),/explicit root-reviewed/);
const result={kind:'P02-actual-production-parent-custody-projection-control',oldProjectionReproducesActual18Failure:true,newProjectionPreservesExactParentCustody:true,nativeProductCompatibilityPassed:true,nativeHistoricalAnchors:anchors.map(x=>x.id),missingCustodyStillRejected:true,oldSourceSHA256:sha(fs.readFileSync(path.join(dir,'P02-native-composition-before-parent-custody28-20261007.cjs'))),newSourceSHA256:sha(fs.readFileSync(path.join(dir,'P02-native-composition-remaining15-20261006.cjs'))),sourceOnly:true,owners:0,authFlows:0,businessEffects:0,familyAccepted:false};
if(require.main===module)console.log(JSON.stringify(result));
module.exports=result;
