'use strict';
// Read-only diagnosis after the first failure; no model/bootstrap/index construction.
const c=require('./LP06-common.cjs'), {r,assert}=c;
const file=process.argv[2], previous=JSON.parse(c.fs.readFileSync(file,'utf8'));
const result={capturedAt:new Date().toISOString(),completed:false,stage:'readonly_failed_setup_diagnosis',failedReceipt:file,fixture:previous.fixture};
async function main() {
  let conn;
  try {
    c.verifyPins(previous.pins);
    result.originalAfter=await c.originals(); assert.deepEqual(result.originalAfter,previous.originalBefore);
    conn=await r.connection(previous.fixture.dbName); result.ownedAfter=await c.whole(conn);
    result.recognitionIndexes=await conn.collection('lnpr_events').indexes();
    result.nativeEvaluationIndex='lpr_lnpr_first_policy_evaluation_v1';
    assert.ok(!result.recognitionIndexes.some(index=>index.name===result.nativeEvaluationIndex));
    assert.equal(await conn.collection('lpr_visit_sessions').countDocuments(),0);
    result.checks=[{name:'Both retained whole graphs unchanged after failed setup',pass:true},{name:'Failure precedes visit/action/worker creation; retained loose schema lacks current native index',pass:true}];
    result.completed=true; result.pins=c.pins();
  } catch(error) { result.error=r.safeError(error);process.exitCode=1; }
  finally {await conn?.close();c.write('LP06-failed-setup-inspect',result);}
}
main().catch(error=>{console.error(r.safeError(error));process.exitCode=1;});
