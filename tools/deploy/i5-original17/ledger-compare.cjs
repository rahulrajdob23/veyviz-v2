'use strict';
const assert=require('node:assert/strict');
const {canonical}=require('/workspace/tools/deploy/reports-image-update.cjs');
const g={canonical};
const copy=x=>JSON.parse(JSON.stringify(x));
function compareLedger(b,n,old,floor){
const rewrite=(parts,digest)=>{const p=copy(parts),all=[];for(const part of ['manifest','hooks'])for(const d of p[part]){function walk(v,anc){if(!v||typeof v!=='object')return;if(Array.isArray(v)){v.forEach((x,i)=>walk(x,[...anc,String(i)]));return;}if(typeof v.image==='string'&&/^asia-south1-docker\.pkg\.dev\/veyviz-staging\/veyviz\/operations-ledger-service(?:@|:|$)/.test(v.image)){assert.equal(part,'manifest');assert.equal(d.kind,'Deployment');assert.equal(d.metadata.name,'operations-ledger-service');assert.equal(anc.slice(0,4).join('/'),'spec/template/spec/containers');assert.equal(v.name,'operations-ledger-service');assert.equal(v.image,'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/operations-ledger-service@'+digest);all.push(v);v.image='LEDGER-IMAGE-ONLY';}for(const [k,x] of Object.entries(v))walk(x,[...anc,k]);}walk(d,[]);}assert.equal(all.length,1);return p;};const x=rewrite(b,old),y=rewrite(n,floor);for(const part of ['manifest','hooks'])assert.deepEqual(x[part].map(g.canonical).sort(),y[part].map(g.canonical).sort());}
module.exports={compareLedger};
