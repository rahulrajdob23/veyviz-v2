'use strict';
const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const base='artifacts/workflow-recovery-20261001/execution/',drawing=base+'drawing/';
const mainPath=drawing+'D06-selected-copy-resume-2026-10-03T16-16-40.168Z-0427f92c-2628-472e-a6dd-0df00703409e.json';
const coldPath=drawing+'D06-selected-copy-independent-cold-2026-10-03T16-19-01.344Z-57eebcff-eadd-4fcf-b3db-60026be71075.json';
const read=p=>JSON.parse(fs.readFileSync(p)),sha=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const main=read(mainPath),cold=read(coldPath);assert.equal(main.completed,true);assert.equal(main.stage,'delete_original_publish_reload');
assert(main.checks.length===1&&main.checks.every(c=>c.passed));assert.equal(cold.status,'pass');assert(cold.checks.length===5&&cold.checks.every(c=>c.passed));assert.equal(cold.mainSha,sha(mainPath));
for(const p of main.pins){assert.equal(sha(p.source),p.sourceSha);assert.equal(sha(p.dist),p.distSha);}
for(const [p,h]of Object.entries(main.loadedGraphAfter))assert.equal(sha(p),h);
for(const [p,h]of Object.entries(main.hashes.web))assert.equal(sha('apps/web/'+p),h);
assert.equal(fs.readFileSync('apps/web/.next/BUILD_ID','utf8').trim(),main.buildId);
const result={status:'passed',family:'D06',mainReceipt:mainPath,mainSha:sha(mainPath),independentCold:coldPath,coldSha:sha(coldPath),retainedMandatoryChecks:6,nativePairs:main.pins.length,sourceFiles:Object.keys(main.loadedGraphAfter).length,webFiles:Object.keys(main.hashes.web).length,buildId:main.buildId,qualification:'Actual browser/native duplication, selected-copy correction, deletion, publication and reopen; one independent cold. Original successful duplication actions retained, no redraw or repeated duplication. Earlier product/setup failures retained. Local controlled identity/frame inputs; no inference, deployment or external sends.'};
fs.writeFileSync(base+'baseline/D06-final-independent-verification.json',JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result));
