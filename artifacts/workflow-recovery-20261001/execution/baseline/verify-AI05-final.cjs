const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const d='artifacts/workflow-recovery-20261001/execution/ai-sync/applying-mock/',read=p=>JSON.parse(fs.readFileSync(p)),sha=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'),h=read(d+'AI05-final-tail-handoff.json'),m=read(d+h.main),c=read(d+h.cold);
assert.equal(sha(d+h.main),h.mainRawSHA256);assert.equal(sha(d+h.cold),h.coldRawSHA256);assert.equal(c.mainRawSHA256,h.mainRawSHA256);
for(const r of [m,c]){assert.equal(r.status,'pass');assert.equal(r.checks.length,3);for(const x of r.checks)assert.equal(x.passed,true,x.name);}
assert.deepEqual(c.cloneBefore,c.cloneAfter);assert.deepEqual(c.originalBefore,c.originalAfter);assert.deepEqual(c.pgBefore,c.pgAfter);
for(const [p,s]of Object.entries(c.original380Hashes))assert.equal(sha(p),s,p);
assert.equal(h.nativeLowerBound410.status,410);assert.equal(h.nativeLowerBound410.minimumCursor,'23');assert.equal(h.retiredCloneRows,23);assert.equal(h.originalRows,59);
const report={status:'pass',family:'AI05',priorApplyingProof:'artifacts/workflow-recovery-20261001/execution/baseline/AI-applying-final-independent-verification.json',main:d+h.main,cold:d+h.cold,mainRawSHA256:h.mainRawSHA256,coldRawSHA256:h.coldRawSHA256,mainChecks:3,coldChecks:3,limits:h.limits};
fs.writeFileSync('artifacts/workflow-recovery-20261001/execution/baseline/AI05-final-independent-verification.json',JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({status:'pass',family:'AI05',mainChecks:3,coldChecks:3}));
