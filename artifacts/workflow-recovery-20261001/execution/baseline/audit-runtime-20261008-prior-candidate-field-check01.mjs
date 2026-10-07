import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';
import {resources,resourceHash} from 'file:///C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2/tools/deploy/assert-reviewed-runtime-custody.mjs';
const base='E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline';
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'),pin=p=>({path:p,sha256:hash(p)}),read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const currentPath=path.join(base,'audit-runtime-20261008-render-actual01.json'),priorPath=path.join(base,'full38-admission-after-history-fix-20261007-iam-four-runtime-native-render-result01.json');
assert.equal(hash(currentPath),'54658e29013dd0be201ec5fd431377bcc0f173837567e5ea7ecf241d3e47a5eb');assert.equal(hash(priorPath),'a08e89e9680c956d523dc07cf5141b84cb70079280fc34e1ca7832649d84ed50');
const current=read(currentPath),prior=read(priorPath);assert(current.completed&&prior.completed);assert.equal(current.remoteWrites,0);assert.equal(current.helmMutation,false);
const verify=p=>{assert.equal(hash(p.path),p.sha256);return fs.readFileSync(p.path,'utf8');};
const group=entries=>{const m=new Map();for(const[k,v]of entries)m.set(k,[...(m.get(k)??[]),v]);return m;};
function delta(a,b,p='',out=[]){if(isDeepStrictEqual(a,b))return out;if(a===null||b===null||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b)){out.push({path:p,before:a,after:b});return out;}assert.deepEqual(Object.keys(a).sort(),Object.keys(b).sort(),'field_set_changed');for(const k of Object.keys(a))delta(a[k],b[k],p?p+'.'+k:k,out);return out;}
const result=[];
for(const scope of ['hub','tailscale']){const old=prior.outputs.find(x=>x.scope===scope).candidate,next=current.outputs.find(x=>x.scope===scope).candidate;const before=group(resources(verify(old))),after=group(resources(verify(next)));assert.deepEqual([...before.keys()].sort(),[...after.keys()].sort(),'resource_identity_changed');const changed=[];for(const[k,v]of before){assert.equal(v.length,after.get(k).length,'resource_copy_changed');const fields=delta(v,after.get(k));if(fields.length){assert.equal(scope,'hub');assert.equal(k,'apps/v1/Deployment//policy-audit-service');assert.equal(fields.length,1);assert.equal(fields[0].path,'0.spec.template.spec.containers.0.image');assert.equal(fields[0].after,'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/policy-audit-service@sha256:cd8451928118cd3d698b192d08cc660d12c3639b8d2b380d118ee3946b5887c6');assert.match(fields[0].before,/^asia-south1-docker\.pkg\.dev\/veyviz-staging\/veyviz\/policy-audit-service@sha256:bec6/);changed.push({resource:k,fields});}}assert.equal(changed.length,scope==='hub'?1:0);result.push({scope,priorCandidate:old,currentCandidate:next,currentResourceHash:resourceHash(verify(next)),changed});}
const receipt={kind:'actual-five-key-Audit-successor-versus-qualified-four-key-whole-resource-comparison',rootReviewed:false,actualRender:pin(currentPath),priorRender:pin(priorPath),allResourceIdentitiesAndCopiesPreserved:true,exactOnlyAuditImageFieldChanged:true,allOtherFieldsFullSemanticEqual:true,result,newJobs:0,newScans:0,remoteWrites:0};
const out=path.join(base,'audit-runtime-20261008-prior-candidate-field-comparison01.json');fs.writeFileSync(out,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({receipt:pin(out),changed:result.map(x=>({scope:x.scope,fields:x.changed})),pass:true}));
