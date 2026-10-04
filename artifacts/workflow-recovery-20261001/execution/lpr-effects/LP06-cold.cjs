'use strict';
const c=require('./LP06-common.cjs'), {r,assert}=c;
const mainReceipt=JSON.parse(c.fs.readFileSync(process.argv[2],'utf8'));
const result={capturedAt:new Date().toISOString(),completed:false,stage:'readonly_cold',mainReceipt:process.argv[2],fixture:mainReceipt.fixture,checks:[]};
async function main() {
  let conn;
  try {
    assert.equal(mainReceipt.completed,true); c.verifyPins(mainReceipt.pins);
    conn=await r.connection(mainReceipt.fixture.dbName);
    r.lprModels(conn); r.product('analytics','models/lpr-analytics-summary-fact.model');
    result.evidence=await c.state(conn,mainReceipt.fixture);
    c.assertRecovered(result.evidence,mainReceipt.evidence.initial,mainReceipt.evidence.beforeKill.action.notificationIntent);
    assert.equal(c.canonical(result.evidence),c.canonical(mainReceipt.evidence.recovered));
    result.ownedAfter=await c.whole(conn); assert.deepEqual(result.ownedAfter,mainReceipt.ownedAfter);
    result.originalAfter=await c.originals(); assert.deepEqual(result.originalAfter,mainReceipt.originalBefore);
    // Preserve the separate retained prefix: actual actor order and supported owner purge conflict.
    const retained=JSON.parse(c.fs.readFileSync(c.path.join(__dirname,c.retained[1]),'utf8'));
    result.retainedPrefixQualification={receipt:c.retained[1],checks:retained.checks.filter(x=>/concurrent|double-click|deletion while/i.test(x.name)),closureGap:retained.evidence.closureGap};
    assert.ok(result.retainedPrefixQualification.checks.length>=4 && result.retainedPrefixQualification.checks.every(x=>x.pass));
    c.verifyPins(mainReceipt.pins); result.pins=c.pins();
    result.checks=[{name:'Independent read-only process sees exact recovered action, native fact and unchanged complete graphs',pass:true}];
    result.completed=true; result.stage='cold_complete';
  } catch(error) {result.error=r.safeError(error);process.exitCode=1;}
  finally {await conn?.close();c.write('LP06-cold',result);}
}
main().catch(error=>{console.error(r.safeError(error));process.exitCode=1;});
