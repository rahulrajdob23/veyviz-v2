'use strict';
// Reuse the retained data declaration; P02 has its own effects and exact source freeze.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../../../..'),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function admit(authorization){const file='artifacts/workflow-recovery-20261001/execution/analytics/Analytics-golden-connected-approval-packet-20261005.json',bytes=fs.readFileSync(path.join(root,file));assert.equal(authorization.directHumanApproval,true);assert.equal(sha(bytes),'4c0038cb87bc05576e35ea58d3155f6693a9909eaff5f0d9b12f11daf8f2754a');assert.equal(authorization.packetSha256,sha(bytes));const packet=JSON.parse(bytes),data=fs.readFileSync(path.resolve(root,packet.dataset.path));assert.equal(sha(data),packet.dataset.sha256);const dataset=JSON.parse(data);assert.equal(dataset.scope.tenantId,'f06-8c48a3cf');assert.equal(dataset.scope.siteId,'owned-site');assert.equal(packet.target.mongoDatabase,'workflow_w06_26ad8a1446c443b1aafeb17999870e63');return{packet,dataset};}
module.exports={admit,root,sha};
