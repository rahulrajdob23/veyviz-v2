const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const dir=__dirname;let code=fs.readFileSync(path.join(dir,'R04-retained-hit-after-native.cjs'),'utf8');
assert.ok(code.includes('assert.equal(rebuilt.decisions.events,0)'));
code=code.replace('R04-retained-hit-after-${startedAt','R04-retained-hit-scope-oracle-${startedAt')
  .replace('assert.equal(rebuilt.decisions.events,0);',`assert.equal(rebuilt.decisions.events,6);assert.deepEqual(rebuilt.decisions.byDecision,expected.byDecision);
    const surviving=await coldLpr.visits.findOne({tenantId,id:beforeVisit}).lean();assert.equal(surviving.id,beforeVisit);assert.ok(surviving.entryAt<from);
    assert.deepEqual(surviving.operatorActions,firstCold.operatorActions);
    const retainedActions=surviving.operatorActions.filter(a=>a.action==='visit_decision'&&a.createdAt>=from&&a.createdAt<to);
    assert.deepEqual(retainedActions.map(a=>a.id).sort(),receipts.map(a=>a.actionId).sort());assert.equal(retainedActions.length,6);`)
  .replace('rebuiltDecisions:0,originalFrozenDecisions:9','rebuiltDecisions:6,originalBeforeWindowVisitActionsUnchanged:true,originalFrozenDecisions:9');
const target=path.join(dir,'R04-retained-hit-scope-oracle-native.cjs');assert.ok(!fs.existsSync(target));fs.writeFileSync(target,code);
let guard=fs.readFileSync(path.join(dir,'R04-retained-hit-built-guard.cjs'),'utf8').replace('R04-retained-hit-after-native.cjs','R04-retained-hit-scope-oracle-native.cjs').replace('R04-RETAINED-HIT-BUILT-GUARD.json','R04-RETAINED-HIT-SCOPE-ORACLE-BUILT-GUARD.json');
fs.writeFileSync(path.join(dir,'R04-retained-hit-scope-oracle-built-guard.cjs'),guard);
